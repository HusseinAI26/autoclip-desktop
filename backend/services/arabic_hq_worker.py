"""Standalone Arabic HQ worker (plan 4). Launched with -S; imports only its own runtime folder.

Do not import backend here: PyTorch must never enter the API process.

prepare:    download both models into <root>/models/{asr,align}.
transcribe: split 16 kHz mono speech at pauses into <= 25 s chunks, transcribe each chunk with
            Cohere Transcribe Arabic, then align its words with the Arabic wav2vec2 CTC model
            (torchaudio forced_align). Writes {"segments":[{start,end,text,words:[...]}]}.
"""
import argparse
import json
import re
import sys
from pathlib import Path

ASR_MODEL = 'CohereLabs/cohere-transcribe-arabic-07-2026'
ALIGN_MODEL = 'jonatasgrosman/wav2vec2-large-xlsr-53-arabic'
RATE = 16000
MAX_CHUNK = 25.0
MIN_PAUSE = 0.35
DIACRITICS = re.compile(r'[ؐ-ًؚ-ٰٟۖ-ۭ]')


def normalize(text):
    text = DIACRITICS.sub('', text).replace('ـ', '')
    text = re.sub('[إأآٱ]', 'ا', text)
    return text.replace('ة', 'ه').replace('ى', 'ي')


def chunks(audio, np):
    """(start, end) sample ranges: speech split at quiet frames, merged up to MAX_CHUNK seconds."""
    frame = int(RATE * 0.03)
    count = len(audio) // frame
    if not count:
        return []
    energy = np.sqrt(np.mean(audio[: count * frame].reshape(count, frame) ** 2, axis=1) + 1e-12)
    quiet = energy < max(np.percentile(energy, 20) * 2.0, 1e-3)
    spans, start, run = [], 0, 0
    for i, q in enumerate(quiet):
        run = run + 1 if q else 0
        length = (i - start) * frame / RATE
        if (run * 0.03 >= MIN_PAUSE and length > 4) or length >= MAX_CHUNK:
            spans.append((start * frame, (i + 1) * frame))
            start, run = i + 1, 0
    if start < count:
        spans.append((start * frame, len(audio)))
    return [(s, e) for s, e in spans if e - s > RATE * 0.3 and energy[s // frame:max(s // frame + 1, e // frame)].max() > 2e-3]


def align(words, piece, processor, model, torch, torchaudio):
    """Per-word (start, end) seconds inside `piece` via CTC forced alignment; None when it fails."""
    vocab = processor.tokenizer.get_vocab()
    blank = processor.tokenizer.pad_token_id
    space = vocab.get('|')
    targets, owners = [], []
    for index, word in enumerate(words):
        letters = [vocab[c] for c in normalize(word) if c in vocab]
        if not letters:
            continue
        if targets and space is not None:
            targets.append(space)
            owners.append(-1)
        targets.extend(letters)
        owners.extend([index] * len(letters))
    if not targets:
        return None
    with torch.inference_mode():
        values = processor(piece, sampling_rate=RATE, return_tensors='pt').input_values.to(model.device)
        emission = torch.log_softmax(model(values).logits, dim=-1)
    if emission.shape[1] < len(targets):
        return None
    labels, _scores = torchaudio.functional.forced_align(emission.cpu().float(), torch.tensor([targets], dtype=torch.int32),
                                                          blank=blank)
    labels = labels[0].tolist()
    seconds_per_frame = len(piece) / RATE / emission.shape[1]
    spans = {}
    k = -1
    previous = blank
    for frame, label in enumerate(labels):
        if label != blank and (label != previous or previous == blank):
            k += 1
        if label != blank and 0 <= k < len(owners) and owners[k] >= 0:
            lo, hi = spans.get(owners[k], (frame, frame))
            spans[owners[k]] = (min(lo, frame), max(hi, frame))
        previous = label
    times = []
    for index in range(len(words)):
        if index not in spans:
            return None
        lo, hi = spans[index]
        times.append((lo * seconds_per_frame, (hi + 1) * seconds_per_frame))
    return times


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['prepare', 'transcribe'])
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--result', type=Path, required=True)
    parser.add_argument('--audio', type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(args.root / 'runtime'))
    models = args.root / 'models'
    if args.action == 'prepare':
        from huggingface_hub import snapshot_download
        snapshot_download(ASR_MODEL, local_dir=str(models / 'asr'))
        snapshot_download(ALIGN_MODEL, local_dir=str(models / 'align'),
                          allow_patterns=['*.json', '*.bin', '*.safetensors', '*.txt'])
        args.result.write_text(json.dumps({'ok': True}), encoding='utf-8')
        return
    import numpy as np
    import soundfile
    import torch
    import torchaudio
    from transformers import AutoProcessor, CohereAsrForConditionalGeneration, Wav2Vec2ForCTC, Wav2Vec2Processor
    audio, rate = soundfile.read(str(args.audio), dtype='float32')
    if rate != RATE:
        raise SystemExit('expected 16 kHz audio')
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    processor = AutoProcessor.from_pretrained(str(models / 'asr'))
    model = CohereAsrForConditionalGeneration.from_pretrained(
        str(models / 'asr'), torch_dtype=torch.float16 if device == 'cuda' else torch.float32).to(device)
    align_processor = Wav2Vec2Processor.from_pretrained(str(models / 'align'))
    align_model = Wav2Vec2ForCTC.from_pretrained(str(models / 'align')).to(device)
    segments = []
    for start, end in chunks(audio, np):
        piece = audio[start:end]
        inputs = processor(piece, sampling_rate=RATE, return_tensors='pt', language='ar')
        inputs.to(model.device, dtype=model.dtype)
        with torch.inference_mode():
            output = model.generate(**inputs, max_new_tokens=256)
        text = processor.decode(output, skip_special_tokens=True)
        text = (text[0] if isinstance(text, list) else text).strip()
        if not text:
            continue
        words = text.split()
        offset = start / RATE
        item = {'start': offset, 'end': end / RATE, 'text': text}
        try:
            times = align(words, piece, align_processor, align_model, torch, torchaudio)
        except Exception:  # noqa: BLE001 - keep the sentence without word timing
            times = None
        if times:
            item['words'] = [{'text': w, 'start': offset + a, 'end': offset + b} for w, (a, b) in zip(words, times)]
        segments.append(item)
    args.result.write_text(json.dumps({'segments': segments}, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    main()
