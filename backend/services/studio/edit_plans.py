"""Apply a narrow, validated set of edits to an in-memory Studio draft."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from backend.services.studio.models import Draft, GenerationOptions, Scene


class EditPlan(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    hook: str | None = Field(default=None, max_length=120)
    subtitles: bool | None = None
    title_visible: bool | None = None
    original_audio: bool | None = None
    caption_mode: Literal['word_pop', 'karaoke'] | None = None
    stock_footage: bool | None = None
    cut_silence: bool | None = None

    @model_validator(mode='after')
    def nonempty(self):
        if not self.model_dump(exclude_none=True):
            raise ValueError('An edit plan must specify at least one change.')
        return self


class OneClickEdit(BaseModel):
    model_config = ConfigDict(extra='forbid')
    draft: Draft
    edit: EditPlan


def apply_plan(draft, plan, video=None):
    changes = plan.model_dump(exclude_none=True)
    if draft.packaging is not None and any(key in changes for key in ('hook', 'title_visible', 'caption_mode', 'stock_footage', 'cut_silence')):
        raise ValueError('This template uses its own caption and layout pipeline.')
    data = draft.model_dump()
    subtitle = changes.get('subtitles')
    if subtitle is not None and data['packaging'] is not None:
        data['packaging']['captions_enabled'] = subtitle
    settings = data['generation_options']
    if settings or 'caption_mode' in changes or changes.get('stock_footage') or changes.get('cut_silence'):
        if settings is None:
            settings = GenerationOptions(captions=draft.subtitles, text_hook=draft.title_visible).model_dump()
        if 'stock_footage' in changes and not settings['processing_configured']:
            settings.update(captions=draft.subtitles, text_hook=draft.title_visible)
        if subtitle is not None:
            settings['captions'] = subtitle
        if 'title_visible' in changes:
            settings['text_hook'] = changes['title_visible']
        if 'caption_mode' in changes:
            settings.update(caption_style_configured=True, caption_mode=changes.pop('caption_mode'))
        if 'stock_footage' in changes:
            stock = changes.pop('stock_footage')
            settings.update(processing_configured=settings['processing_configured'] or stock, stock_footage=stock)
        if 'cut_silence' in changes:
            cut = changes.pop('cut_silence')
            if cut:
                if draft.media_layers or draft.text_layers or any(
                    scene.speed != 1 or scene.gap_before_frames or scene.gap_after_frames or scene.cut_transition_duration
                    for scene in draft.scenes
                ):
                    raise ValueError('Cut silence before adding timed layers, transitions, or speed changes.')
                from backend.services.studio.boundaries import audio_silences
                from backend.services.studio.clip_layout import cut_silent_spans
                scenes = cut_silent_spans(data['scenes'], audio_silences(video))
                data['scenes'] = [Scene.model_validate(scene).model_dump() for scene in scenes]
            settings['cut_silence'] = cut
        data['generation_options'] = settings
    changes.pop('stock_footage', None)
    changes.pop('cut_silence', None)
    return Draft.model_validate({**data, **changes})
