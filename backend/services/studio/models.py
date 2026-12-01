from backend.core.failure_codes import UserFacingError
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from backend.services.studio.templates.spec import HTML_TEMPLATE_IDS

Goal = Literal['content', 'highlight', 'promo']
Language = Literal['source', 'zh', 'en', 'ja']

class SourceWindow(BaseModel):
    """Absolute range on the original source, in seconds."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    start: float = Field(default=0, ge=0)
    end: float = Field(gt=0)

    @model_validator(mode='after')
    def ordered(self):
        if self.end <= self.start:
            raise ValueError('source_window.end must be greater than start')
        return self


class ManualClip(SourceWindow):
    """A user-authored exact clip cut with copy that must survive generation."""
    title: str = Field(default='', max_length=200)
    description: str = Field(default='', max_length=2000)



class GenerationOptions(BaseModel):
    """Versioned choices for the seven-step local generation workflow."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    version: Literal[1] = 1
    clip_type: Literal['default', 'auto', 'speaker', 'gaming', 'stream', 'commentary'] = 'default'
    stream_camera_region: tuple[float, float, float, float] | None = None
    stream_gameplay_region: tuple[float, float, float, float] | None = None
    stream_camera_share: float = Field(default=.5, gt=0, lt=1)
    # Plan 2: which channel or recording series this layout belongs to (layout memory).
    layout_key: str | None = Field(default=None, max_length=220)
    caption_position: tuple[float, float] | None = None
    parts_mode: bool = False
    part_boundaries: list[float] | None = None

    @property
    def manual_only(self) -> bool:
        return bool(self.manual_clips and self.clip_count == len(self.manual_clips))

    @property
    def needs_moment_analysis(self) -> bool:
        return not (self.parts_mode or self.manual_only)
    part_duration: float = Field(default=60, gt=0)
    clip_count: int | None = Field(default=None, gt=0, strict=True)
    manual_clips: list[ManualClip] = Field(default_factory=list, max_length=100)
    processing_configured: bool = False
    stock_footage: bool = False
    cut_silence: bool = False
    captions: bool = True
    text_hook: bool = True
    social_banner: bool = False
    social_handle: str = Field(default='', max_length=200)
    title_style: Literal['clickbait', 'descriptive'] = 'clickbait'
    # Studio page Look (reference StudioPage): which look the user picked for an edited video.
    studio_look: Literal['explainer', 'mix', 'hyper', 'classic'] | None = None
    caption_style_configured: bool = False
    caption_outline: int = Field(default=6, ge=0, le=12)
    caption_shadow: int = Field(default=2, ge=0, le=12)
    caption_background: bool = False
    caption_mode: Literal['word_pop', 'karaoke'] = 'karaoke'
    caption_font: Literal['burbank', 'futura', 'figtree', 'gnomon', 'avocado',
                          'luckiest_guy', 'montserrat', 'oswald', 'poppins',
                          'dm_sans', 'dm_sans_italic', 'dm_serif', 'dm_serif_italic',
                          'bebas_neue', 'anton', 'bangers', 'impact'] = 'burbank'
    highlight_color: str = Field(default='#FFD700', pattern=r'^#[0-9a-fA-F]{6}$')
    # Plan 3: caption size and colour look chosen in the wizard reach every clip.
    caption_size: float = Field(default=1, ge=.5, le=2, allow_inf_nan=False)
    color_look: Literal['original', 'cinematic', 'gaming', 'warm', 'clean', 'mono', 'muted', 'vivid'] = 'original'
    # Plan 6: the file quality chosen at the end of the wizard (same values as the editor's Export quality).
    export_quality: Literal['compact', 'standard', 'high'] = 'standard'
    # Plan 6: the wizard's Format asked for a 16:9 file (Landscape or Both): the 'original' version keeps
    # the whole frame. Without it 'original' stays the default vertical version, as before.
    landscape: bool = False
    # Hook text on the video (text_hook turns it on/off): one design for every clip, editable per clip later.
    hook_design: Literal['plain', 'impact', 'card', 'comic', 'neon', 'arena', 'editorial', 'pixel', 'frosted', 'custom'] = 'plain'
    hook_accent: str | None = Field(default=None, pattern=r'^#[0-9a-fA-F]{6}$')
    hook_color: str = Field(default='#FFFFFF', pattern=r'^#[0-9a-fA-F]{6}$')
    hook_plate: bool = False
    hook_scale: float = Field(default=1, ge=.5, le=2, allow_inf_nan=False)
    hook_y: float = Field(default=.12, ge=.06, le=.70, allow_inf_nan=False)
    hook_duration: float = Field(default=4, ge=.5, le=10, allow_inf_nan=False)

    @model_validator(mode='after')
    def include_manual_clips(self):
        if self.processing_configured and self.social_banner and not self.social_handle.strip():
            raise ValueError("A social handle is required for the banner")
        if self.stream_camera_region is not None:
            x, y, width, height = self.stream_camera_region
            if not (0 <= x < x + width <= 1 and 0 <= y < y + height <= 1):
                raise ValueError('Invalid Stream camera rectangle')
        if self.stream_gameplay_region is not None:
            x, y, width, height = self.stream_gameplay_region
            if not (0 <= x < x + width <= 1 and 0 <= y < y + height <= 1):
                raise ValueError('Invalid Stream gameplay rectangle')
        if self.caption_position is not None and not all(.05 <= value <= .95 for value in self.caption_position):
            raise ValueError('Caption coordinates must stay inside the output safe area')
        if self.parts_mode and self.part_duration < 1 / 30:
            raise ValueError('A part must be at least one output frame (1/30 second)')
        if len({(clip.start, clip.end) for clip in self.manual_clips}) != len(self.manual_clips):
            raise ValueError('Manual clips must have distinct ranges')
        if self.part_boundaries is not None and (
            not self.parts_mode or any(a >= b for a, b in zip(self.part_boundaries, self.part_boundaries[1:]))
        ):
            raise ValueError('Part boundaries must be strictly increasing in Parts Mode')
        if self.clip_count is not None:
            self.clip_count = max(self.clip_count, len(self.manual_clips))
        return self


class Preferences(BaseModel):
    model_config = ConfigDict(extra='forbid')
    goal: Goal = 'content'
    language: Language = 'source'
    aspect: Literal['original', 'portrait', 'landscape'] = 'original'
    duration: int = Field(30, ge=1)

class CropPoint(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    # Seconds from the start of the scene; the framing holds until the next point.
    start: float = Field(ge=0)
    crop_x: float = Field(ge=0, le=1)
    # 'crop' follows crop_x; 'fit' shows the whole frame on a blurred backdrop (text cards, slides, no faces).
    mode: Literal['crop', 'fit'] = 'crop'
    # Seconds spent easing from the previous crop_x. 0 is a hard cut (a shot change, or the first point).
    ease: float = Field(default=0, ge=0, le=2)
    zoom: float = Field(default=1, ge=1, le=2, allow_inf_nan=False)


class AudioGainKeyframe(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    time: float = Field(ge=0, le=600)
    value: float = Field(ge=0, le=1)
    easing: Literal['linear', 'ease_in', 'ease_out', 'ease_in_out', 'step'] = 'linear'


class SceneGraphic(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)

    x: float = Field(default=.1, ge=0, le=1)
    y: float = Field(default=.1, ge=0, le=1)
    width: float = Field(default=.25, ge=.01, le=1)
    height: float = Field(default=.1, ge=.01, le=1)
    fill: str = Field(default='#FFFFFF', pattern=r'^#[0-9a-fA-F]{6}$')
    stroke: str = Field(default='#000000', pattern=r'^#[0-9a-fA-F]{6}$')
    stroke_width: float = Field(default=0, ge=0, le=.05)


class Scene(BaseModel):
    graphic: SceneGraphic | None = None
    video_effect: Literal['none', 'negative', 'saturation', 'blur'] = 'none'
    video_saturation: float = Field(default=1, ge=0, le=2, allow_inf_nan=False)
    cut_transition: Literal['black', 'white', 'flash', 'wipe_left', 'wipe_up'] = 'black'
    cut_transition_duration: float = Field(default=0, ge=0, le=4, allow_inf_nan=False)
    video_blur: float = Field(default=1, ge=0, le=4, allow_inf_nan=False)
    video_effect_start: float = Field(default=0, ge=0, le=1800, allow_inf_nan=False)
    video_effect_end: float | None = Field(default=None, ge=0, le=1800, allow_inf_nan=False)
    video_mask: Literal['none', 'cinema', 'inset'] = 'none'
    video_x: float = Field(default=0, ge=-.5, le=.5)
    video_y: float = Field(default=0, ge=-.5, le=.5)
    video_scale: float = Field(default=1, ge=.5, le=2)
    video_scale_x: float | None = Field(default=None, ge=.5, le=2)
    video_scale_y: float | None = Field(default=None, ge=.5, le=2)
    video_rotation: float = Field(default=0, ge=-180, le=180)
    video_opacity: float = Field(default=1, ge=0, le=1)
    video_blend: Literal['normal', 'multiply'] = 'normal'
    gap_before_frames: int = Field(default=0, ge=0, le=54000)
    gap_after_frames: int = Field(default=0, ge=0, le=54000)
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    freeze_frames: int = Field(default=0, ge=0, le=300)
    audio_gain: float = Field(default=1, ge=0, le=1, allow_inf_nan=False)
    audio_muted: bool = False
    audio_gain_keyframes: list[AudioGainKeyframe] = Field(default_factory=list, max_length=100)
    framing_source: Literal["auto", "manual"] | None = None
    framing_adjusted: bool = False
    framing_locked: bool = False
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    id: str = Field(pattern=r'^[a-zA-Z0-9_-]+$', min_length=1, max_length=100)
    label: str = Field(default='片段', max_length=120)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    evidence: str = Field(default='', max_length=1000)
    # Per-scene horizontal framing for the crop layout (0 = left, 1 = right); None follows the draft.
    crop_x: float | None = Field(default=None, ge=0, le=1, allow_inf_nan=False)
    # Speaker-following framing: piecewise-constant crop_x over the scene. Empty/None = static crop_x.
    crop_track: list[CropPoint] | None = Field(default=None)

    @model_validator(mode='after')
    def interval(self):
        if self.end <= self.start:
            raise ValueError('Scene end must be later than start')
        if len({keyframe.time for keyframe in self.audio_gain_keyframes}) != len(self.audio_gain_keyframes):
            raise ValueError('Scene audio gain keyframes must have unique times')
        self.audio_gain_keyframes.sort(key=lambda keyframe: keyframe.time)
        output_duration = (
            max(1, round((self.end - self.start) * 30 / self.speed)
                + self.freeze_frames + self.gap_before_frames + self.gap_after_frames) / 30
        )
        if any(keyframe.time > output_duration + 1e-8 for keyframe in self.audio_gain_keyframes):
            raise ValueError('Scene audio gain keyframes must stay within the rendered scene duration')
        return self

class PackagingCue(BaseModel):
    """One caption line in source seconds: text in the audience language, plus the original.

    `emphasis` is one short phrase already inside `text`. `speaker` is who is talking.
    Both default to empty so a version 1 payload saved before these fields still loads.
    """
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    text: str = Field(min_length=1, max_length=600)
    original: str = Field(default='', max_length=900)
    emphasis: str = Field(default='', max_length=30)
    speaker: str = Field(default='', max_length=40)


class PackagingSpeaker(BaseModel):
    """Lower-third nameplate shown when this person first appears (source seconds)."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    at: float = Field(ge=0)
    name: str = Field(min_length=1, max_length=40)
    role: str = Field(default='', max_length=60)


class PackagingMark(BaseModel):
    """A commentary tag or a highlighted word anchored at a source time."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    at: float = Field(ge=0)
    text: str = Field(min_length=1)


class PackagingNumber(BaseModel):
    """A figure the speaker actually said. The overlay may count up to `value`."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    at: float = Field(ge=0)
    value: float = Field(allow_inf_nan=False)
    unit: str = Field(default='', max_length=12)
    text: str = Field(default='', max_length=40)


class PackagingGloss(BaseModel):
    """A numbered footnote card. Title and body stay inside the template's length caps."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    at: float = Field(ge=0)
    title: str = Field(min_length=1, max_length=24)
    body: str = Field(default='', max_length=80)


_CLASSIC_TEMPLATES = {'interview_zh', 'podcast_en'}
_HTML_TEMPLATES = set(HTML_TEMPLATE_IDS)
_CLASSIC_STYLES = {
    'interview_zh': ('classic', 'boxed', 'spotlight'),
    'podcast_en': ('pop', 'boxed', 'cinematic'),
}


class Packaging(BaseModel):
    """Automatic template packaging, generated once per content and audience language.

    Version 1 is the classic ASS family (`interview_zh`, `podcast_en`) and stays readable.
    Version 2 adds the HTML templates and the optional editorial/street lists (kicker, the
    emphasis list, numbers, gloss). A version 1 payload that carries those lists is rejected.
    Per-cue emphasis, the cue's speaker and `deck` are optional on version 1: old projects omit
    them and still load, and classic ASS does not paint them.
    """
    model_config = ConfigDict(extra='forbid')
    version: Literal[1, 2] = 1
    template: str
    audience_language: Literal['zh', 'en']
    source_language: Literal['zh', 'en', 'other'] = 'other'
    title_lines: list[str] = Field(default_factory=list, max_length=2)
    title_accent_line: int = Field(default=1, ge=0, le=1)
    cues: list[PackagingCue] = Field(default_factory=list)
    speakers: list[PackagingSpeaker] = Field(default_factory=list, max_length=8)
    tags: list[PackagingMark] = Field(default_factory=list, max_length=8)
    tags_enabled: bool = True
    # #367: users can switch the template captions off; titles/nameplates stay.
    captions_enabled: bool = True
    # Interview clips do not burn 「主持人：」 onto the Chinese line. The nameplate is separate.
    speaker_prefix: bool = False
    highlights: list[PackagingMark] = Field(default_factory=list, max_length=40)
    burned_captions: bool = False
    fallback: bool = False
    # Visual style inside the classic templates; None = the golden default (classic / pop).
    style: Literal['classic', 'boxed', 'spotlight', 'pop', 'cinematic'] | None = None
    # Content mood chosen by the model; it picks the palette and style (packaging.choose_look).
    mood: Literal['calm', 'serious', 'bold', 'warm', 'playful'] | None = None
    palette: Literal['azure', 'amber', 'coral', 'mint', 'lemon', 'rose', 'lilac'] | None = None
    kicker: str = Field(default='', max_length=16)
    # English italic line above a magazine headline. Classic ASS ignores it.
    deck: str = Field(default='', max_length=80)
    # Magazine folio, for example "DWARKESH PODCAST · 2026.04.15". Empty keeps 原片 only.
    issue: str = Field(default='', max_length=80)
    emphasis: list[PackagingMark] = Field(default_factory=list, max_length=12)
    numbers: list[PackagingNumber] = Field(default_factory=list, max_length=6)
    gloss: list[PackagingGloss] = Field(default_factory=list, max_length=6)

    @model_validator(mode='after')
    def short_title_lines(self):
        self.title_lines = [line.strip() for line in self.title_lines if line.strip()]
        if any(len(line) > 40 for line in self.title_lines):
            raise UserFacingError('标题每行最多 40 个字符')
        classic = self.template in _CLASSIC_TEMPLATES
        html = self.template in _HTML_TEMPLATES
        if not classic and not html:
            raise UserFacingError('未知包装模板')
        if html and self.version != 2:
            raise UserFacingError('HTML 模板需要 packaging version 2')
        if html:
            from backend.services.studio.templates.registry import get
            get(self.template)
        extended = bool(self.kicker or self.emphasis or self.numbers or self.gloss)
        if self.version == 1 and extended:
            raise UserFacingError('version 1 不包含扩展包装字段')
        if classic:
            allowed = _CLASSIC_STYLES[self.template]
            if self.style is not None and self.style not in allowed:
                raise UserFacingError('这个模板不支持所选样式')
        elif self.style is not None:
            raise UserFacingError('这个模板不支持所选样式')
        return self


class CaptionWord(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    text: str = Field(min_length=1, max_length=4000)


class DraftCaption(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, str_strip_whitespace=True)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    text: str = Field(min_length=1, max_length=4000)

    words: list[CaptionWord] | None = Field(default=None, max_length=4000)

    @model_validator(mode='after')
    def interval(self):
        if self.end <= self.start:
            raise ValueError('Caption end must be later than start')
        if self.words:
            previous = self.start
            for word in self.words:
                if not previous <= word.start < word.end <= self.end:
                    raise ValueError('Caption words must be ordered and contained in the cue')
                previous = word.end
            if ''.join(''.join(word.text.split()) for word in self.words) != ''.join(self.text.split()):
                raise ValueError('Caption word timing must match the caption text')
        return self


class ScalarKeyframe(BaseModel):
    """A bounded scalar property sample on the draft output clock."""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    time: float = Field(ge=0, le=10)
    value: float = Field(ge=.06, le=.70)
    easing: Literal['linear', 'ease_in', 'ease_out', 'ease_in_out', 'step'] = 'linear'


class RotationKeyframe(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    time: float = Field(ge=0, le=10)
    value: float = Field(ge=-180, le=180)
    easing: Literal['linear', 'ease_in', 'ease_out', 'ease_in_out', 'step'] = 'linear'


class PositionKeyframe(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    time: float = Field(ge=0, le=10)
    value: float = Field(ge=.05, le=.95)
    easing: Literal['linear', 'ease_in', 'ease_out', 'ease_in_out', 'step'] = 'linear'


class OpacityKeyframe(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    time: float = Field(ge=0, le=10)
    value: float = Field(ge=0, le=1)
    easing: Literal['linear', 'ease_in', 'ease_out', 'ease_in_out', 'step'] = 'linear'


class TitleTypography(BaseModel):
    model_config = ConfigDict(extra='forbid')
    size: int = Field(default=7, ge=2, le=18)
    bold: bool = False
    italic: bool = False
    underline: bool = False
    align: Literal['left', 'center', 'right'] = 'center'
    spacing: int = Field(default=20, ge=0, le=80)
    fill: str = Field(default='#FFFFFF', pattern=r'^#[0-9a-fA-F]{6}$')
    plate: bool = False
    padding: int = Field(default=2, ge=0, le=8)
    radius: int = Field(default=2, ge=0, le=8)
    border: int = Field(default=0, ge=0, le=2)
    plate_offset: int = Field(default=0, ge=-8, le=8)


class MediaLayer(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    id: str = Field(pattern=r'^[a-f0-9]{32}$')
    asset_id: str = Field(pattern=r'^[a-f0-9]{32}$')
    role: Literal['broll', 'logo', 'banner', 'intro', 'outro', 'sound', 'sticker']
    start: float = Field(ge=0, le=1800)
    duration: float = Field(ge=.05, le=1800)
    gain: float = Field(default=.35, ge=0, le=1)
    muted: bool = False
    fade: float = Field(default=0, ge=0, le=10)
    sticker_motion: Literal['none', 'bounce'] = 'none'
    sticker_size: float = Field(default=.20, ge=.05, le=.60)
    # Plan 3: built-in image stickers sit where the user drops them (centre of the sticker).
    sticker_x: float = Field(default=.5, ge=0, le=1)
    sticker_y: float = Field(default=.5, ge=0, le=1)


class TextLayer(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, str_strip_whitespace=True)
    id: str = Field(pattern=r'^[a-f0-9]{32}$')
    kind: Literal['text', 'quote', 'list', 'lower_third', 'comparison', 'checklist', 'headline', 'counter', 'tag', 'comment', 'stamp', 'social_post', 'editorial', 'bars', 'rising_bars', 'word_pop'] = 'text'
    text: str = Field(min_length=1, max_length=240)
    start: float = Field(ge=0, le=1800)
    duration: float = Field(ge=.05, le=1800)
    x: float = Field(default=.5, ge=0, le=1)
    y: float = Field(default=.5, ge=0, le=1)
    size: float = Field(default=.05, ge=.02, le=.12)
    color: str = Field(default='#FFFFFF', pattern=r'^#[0-9a-fA-F]{6}$')
    motion: Literal['none', 'fade', 'slide', 'blur_in', 'slam'] = 'none'
    counter_target: int = Field(default=100, ge=-999999, le=999999)


class Draft(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'^[a-zA-Z0-9_-]+$', max_length=100)
    editor_schema_version: Literal[1] = 1
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default='', max_length=2000)
    hook: str = Field(default='', max_length=120)
    # Plan 4: words the clip picker suggested for stock footage ("" = derive from the transcript).
    broll_query: str = Field(default='', max_length=80)
    scenes: list[Scene] = Field(min_length=1)
    text_layers: list[TextLayer] = Field(default_factory=list, max_length=12)
    media_layers: list[MediaLayer] = Field(default_factory=list, max_length=12)
    brand_color: str = Field(default='#FFFFFF', pattern=r'^#[0-9a-fA-F]{6}$')
    brand_palette: list[str] = Field(default_factory=list, max_length=3)
    language: Language = 'source'
    aspect: Literal['original', 'portrait', 'landscape'] = 'original'
    export_quality: Literal["standard", "compact", "high"] = "standard"
    output_fps: Literal[24, 25, 30, 50, 60] = 30
    canvas_size: tuple[int, int] | None = None
    canvas_background: str = Field(default='#000000', pattern=r'^#[0-9a-fA-F]{6}$')
    layout: Literal['fit', 'crop', 'blur', 'window'] = 'fit'
    crop_x: float = Field(default=.5, ge=0, le=1, allow_inf_nan=False)
    title_style: Literal['plain', 'impact', 'card', 'comic', 'neon', 'arena', 'editorial', 'pixel', 'frosted', 'custom'] = 'plain'
    title_typography: TitleTypography = Field(default_factory=TitleTypography)
    title_template_version: Literal[1, 2, 3, 4, 5, 6] = 1
    title_font_family: Literal['display', 'condensed', 'sans'] = 'display'
    title_duration: float = Field(default=4, ge=.5, le=10, allow_inf_nan=False)
    color_filter: Literal["original", "cinematic", "gaming", "warm", "clean", "mono", "muted", "vivid"] = "original"
    title_motion: bool = True
    title_scale: float = Field(default=1, ge=.5, le=2, allow_inf_nan=False)
    title_scale_x: float = Field(default=1, ge=.5, le=2, allow_inf_nan=False)
    title_scale_y: float = Field(default=1, ge=.5, le=2, allow_inf_nan=False)
    title_x: float = Field(default=.5, ge=.05, le=.95, allow_inf_nan=False)
    title_x_keyframes: list[PositionKeyframe] = Field(default_factory=list, max_length=50)
    title_y: float = Field(default=.12, ge=.06, le=.70, allow_inf_nan=False)
    title_y_keyframes: list[ScalarKeyframe] = Field(default_factory=list, max_length=50)
    title_rotation: float = Field(default=0, ge=-180, le=180, allow_inf_nan=False)
    title_rotation_keyframes: list[RotationKeyframe] = Field(default_factory=list, max_length=50)
    title_opacity: float = Field(default=1, ge=0, le=1, allow_inf_nan=False)
    title_opacity_keyframes: list[OpacityKeyframe] = Field(default_factory=list, max_length=50)
    title_blend_mode: Literal['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten'] = 'normal'
    title_visible: bool = True
    caption_scale: float = Field(default=1, ge=.5, le=2, allow_inf_nan=False)
    caption_rotation: float = Field(default=0, ge=-180, le=180, allow_inf_nan=False)
    title_accent: str | None = Field(default=None, pattern=r'^#[0-9a-fA-F]{6}$')
    subtitles: bool = True
    caption_cues: list[DraftCaption] | None = Field(default=None)
    subtitle_style: Literal['clean', 'bold', 'box', 'accent'] = 'clean'
    original_audio: bool = True
    # Plan 5: voice clean-up. 'default' follows Settings -> Project defaults -> Audio clean-up.
    audio_denoise: Literal['default', 'off', 'light', 'strong'] = 'default'
    game_music: Literal['default', 'keep', 'lower'] = 'default'
    revision: int = Field(default=1, ge=1)
    updated_at: str = ''
    origin: str = 'manual'
    parent_draft_id: str | None = Field(default=None, pattern=r'^[a-zA-Z0-9_-]+$', max_length=100)
    parent_revision: int | None = Field(default=None, ge=1)
    packaging: Packaging | None = None
    # (top, bottom) of burned captions as fractions of the frame height, blurred out before layout:
    # an English version of a source with Chinese captions in the picture.
    caption_mask: tuple[float, float] | None = None
    generation_options: GenerationOptions | None = None
    clip_layout: Literal["default", "speaker", "gaming", "gaming_facecam", "stream", "stream_facecam", "commentary_cam"] | None = None
    clip_layout_reason: str | None = None
    facecam_region: tuple[float, float, float, float] | None = None

    @model_validator(mode='after')
    def title_version(self):
        import re
        if any(not re.fullmatch(r'#[0-9a-fA-F]{6}', color) for color in self.brand_palette):
            raise ValueError('Brand colors must be six-digit HEX values')
        if len({layer.id for layer in self.text_layers}) != len(self.text_layers):
            raise ValueError('Text layer IDs must be unique')
        if len({layer.id for layer in self.media_layers}) != len(self.media_layers):
            raise ValueError('Media layer IDs must be unique')
        if self.canvas_size and any(size < 160 or size > 3840 or size % 2 for size in self.canvas_size):
            raise ValueError('Canvas dimensions must be even and between 160 and 3840 pixels')
        if len({keyframe.time for keyframe in self.title_x_keyframes}) != len(self.title_x_keyframes):
            raise ValueError('Title horizontal position keyframes must have unique times')
        self.title_x_keyframes.sort(key=lambda keyframe: keyframe.time)
        if len({keyframe.time for keyframe in self.title_y_keyframes}) != len(self.title_y_keyframes):
            raise ValueError('Title position keyframes must have unique times')
        self.title_y_keyframes.sort(key=lambda keyframe: keyframe.time)
        if len({keyframe.time for keyframe in self.title_rotation_keyframes}) != len(self.title_rotation_keyframes):
            raise ValueError('Title rotation keyframes must have unique times')
        self.title_rotation_keyframes.sort(key=lambda keyframe: keyframe.time)
        if len({keyframe.time for keyframe in self.title_opacity_keyframes}) != len(self.title_opacity_keyframes):
            raise ValueError('Title opacity keyframes must have unique times')
        self.title_opacity_keyframes.sort(key=lambda keyframe: keyframe.time)
        for keyframes in (self.title_x_keyframes, self.title_y_keyframes, self.title_rotation_keyframes, self.title_opacity_keyframes):
            if any(keyframe.time > self.title_duration + 1e-8 for keyframe in keyframes):
                raise ValueError('Title keyframes must stay within the opening title duration')
        if self.facecam_region is not None:
            x, y, width, height = self.facecam_region
            if not (0 <= x < x + width <= 1 and 0 <= y < y + height <= 1):
                raise ValueError('Invalid facecam region')
        if self.clip_layout in ('gaming_facecam', 'stream_facecam', 'commentary_cam') and self.facecam_region is None:
            raise ValueError('Facecam region is required')
        if self.title_template_version == 6 and self.title_style in ('plain', 'impact', 'card'):
            raise UserFacingError('文字模板版本 6 仅支持六款设计预设')
        if self.title_template_version in (4, 5) and self.title_style != 'comic':
            raise UserFacingError('文字模板版本 4/5 仅支持漫画冲击')
        if self.title_style == 'editorial' and self.title_template_version < 2:
            raise UserFacingError('极简大字需要文字模板版本 2 或更新')
        if self.title_style in ('pixel', 'frosted') and self.title_template_version not in (3, 6):
            raise UserFacingError('像素与磨砂模板需要文字模板版本 3 或 6')
        return self

class CreateDraft(BaseModel):
    reuse_existing: bool = False
    clip_ids: list[str] = Field(min_length=1)
    title: str = Field(min_length=1, max_length=200)

class RewriteRequest(BaseModel):
    draft: Draft
    instruction: str = Field(min_length=1, max_length=2000)

class DuplicateDraft(BaseModel):
    model_config = ConfigDict(extra='forbid')
    draft: Draft
    title: str = Field(min_length=1, max_length=200)
    language: Language

    @model_validator(mode='after')
    def valid_title(self):
        self.title = self.title.strip()
        if not self.title:
            raise UserFacingError('请填写新版本名称')
        return self


class ExportDraftRequest(BaseModel):
    revision: int = Field(ge=1)
    variant_id: str | None = Field(default=None, pattern=r'^[a-zA-Z0-9_-]+$', max_length=100)


class BrandingOptions(BaseModel):
    model_config = ConfigDict(extra='forbid')
    outro_enabled: bool = True
    outro_version: str = 'v1'


class PostCopy(BaseModel):
    """Editable copy attached to an export variant; publication validates provider limits."""
    model_config = ConfigDict(extra='forbid')
    title: str = Field(default='', max_length=200)
    description: str = Field(default='', max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=12)


class CoverJob(BaseModel):
    job_id: str
    status: Literal['queued', 'running', 'completed', 'failed']
    error: str | None = None
    instance: str | None = None


class QaCheck(BaseModel):
    """One shadow checker. Buckets only: no paths, captions, or measurements."""
    model_config = ConfigDict(extra='forbid')
    checker: Literal['avsync', 'face', 'loudness', 'jitter', 'ending']
    outcome: Literal['pass', 'fail', 'skip']
    bucket: str = Field(pattern=r'^[a-z0-9_]{1,32}$')
    duration_ms: int = Field(ge=0, le=60_000)


class QaReport(BaseModel):
    model_config = ConfigDict(extra='forbid')
    schema_version: Literal[1] = 1
    mode: Literal['shadow'] = 'shadow'
    duration_ms: int = Field(ge=0, le=60_000)
    checks: list[QaCheck] = Field(max_length=8)


class OutputVariant(BaseModel):
    """One immutable rendered delivery version derived from a draft revision."""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'^[a-zA-Z0-9_-]+$', min_length=1, max_length=100)
    draft_id: str = Field(pattern=r'^[a-zA-Z0-9_-]+$', min_length=1, max_length=100)
    draft_revision: int = Field(ge=1)
    # Stable identity of the clip (source moment) every platform version belongs to.
    clip_id: str | None = Field(default=None, pattern=r'^[a-zA-Z0-9_-]+$', max_length=100)
    strategy_id: str = Field(min_length=1, max_length=64)
    strategy_version: int = Field(default=1, ge=1)
    branding: BrandingOptions = Field(default_factory=BrandingOptions)
    # on_demand: ranked below the automatic limit; framed, packaged and rendered when the user asks.
    # preparing: being framed and packaged for that request; it is queued for rendering only once ready.
    status: Literal['queued', 'running', 'completed', 'failed', 'on_demand', 'preparing'] = 'queued'
    render_job_id: str | None = Field(default=None, pattern=r'^[a-zA-Z0-9_-]+$', max_length=100)
    created_at: str = ''
    error: str | None = Field(default=None, max_length=700)
    # Set only when a hard platform limit (e.g. YouTube Shorts 180 s) shortened the moment.
    trimmed_to_sec: int | None = Field(default=None, ge=1)
    # How a vertical version was framed: speaker-following crop, or the full frame on a backdrop.
    framing: Literal['speaker', 'full_frame', 'full_frame_pending', 'full_frame_captions'] | None = None
    # Publish kit: copy written during production, cover designed after the render.
    post: PostCopy | None = None
    cover: Literal['design', 'ai'] | None = None
    cover_job: CoverJob | None = None
    # A backup whose preparation failed or was interrupted: retrying prepares it again instead of
    # rendering the unpackaged draft. `instance` marks which server run is preparing it.
    needs_prepare: bool = False
    instance: str | None = None
    # Shadow quality report. Absent when the gate is off. Never changes the file.
    qa: QaReport | None = None
    # Set on the top three scored portrait clips when the import chose an HTML template.
    html_template: Literal['editorial', 'street', 'news', 'cinema'] | None = None
    # The other automatic portrait clips record why they stayed on classic.
    html_fallback: Literal['rank'] | None = None
    # The import choice, kept when this clip renders classic because it was not in the top three.
    requested_template: Literal['editorial', 'street', 'news', 'cinema'] | None = None




class ImportOptions(BaseModel):
    model_config = ConfigDict(extra='forbid')
    goal: Literal['auto', 'content', 'highlight', 'promo'] = 'auto'
    language: Language = 'source'
    aspect: Literal['original', 'portrait', 'landscape'] | None = None
    duration: int | None = Field(default=None, ge=1)
    instruction: str = Field(default='', max_length=1000)
    platforms: list[str] = Field(default_factory=lambda: ['tiktok', 'youtube_shorts'], min_length=1, max_length=8)
    auto_start: bool = False
    portrait_style: Literal['auto', 'interview', 'podcast'] = 'auto'
    html_template: Literal['editorial', 'street', 'news', 'cinema', 'classic'] | None = None
    recommended_template: Literal['editorial', 'street', 'classic'] | None = None
    branding: BrandingOptions = Field(default_factory=BrandingOptions)
    source_window: SourceWindow | None = None
    generation_options: GenerationOptions | None = None

    @model_validator(mode='after')
    def manual_clips_within_window(self):
        if self.source_window and self.generation_options:
            boundaries = self.generation_options.part_boundaries or ()
            if any(not self.source_window.start < at < self.source_window.end for at in boundaries):
                raise ValueError('Part boundaries must stay inside the selected source window')
            for clip in self.generation_options.manual_clips:
                if clip.start < self.source_window.start or clip.end > self.source_window.end:
                    raise ValueError('Manual clips must stay inside the selected source window')
        return self

    def validate_source_duration(self, duration: float) -> None:
        ranges = list(self.generation_options.manual_clips) if self.generation_options else []
        if self.source_window is not None:
            ranges.append(self.source_window)
        left = self.source_window.start if self.source_window else 0
        right = self.source_window.end if self.source_window else duration
        boundaries = self.generation_options.part_boundaries if self.generation_options else None
        if boundaries is not None and any(b - a < 1 / 30 - 1e-8 for a, b in zip([left, *boundaries], [*boundaries, right])):
            raise ValueError('Edited parts must cover at least one output frame each')
        if any(clip.end > duration for clip in ranges):
            raise ValueError('Selected ranges exceed source duration')

    @model_validator(mode='after')
    def wizard_uses_its_own_style(self):
        # Plan 6: a wizard run is styled by the wizard (captions, look, hook). The old "Editing style"
        # library templates would add a second style system on top, so they never apply to it.
        if self.generation_options is not None and self.generation_options.processing_configured:
            self.html_template = 'classic'
            self.recommended_template = None
        return self

    @model_validator(mode='after')
    def unique_platforms(self):
        from backend.services.platform_strategy import normalize_platform_ids
        self.platforms = normalize_platform_ids(self.platforms)
        return self


class AppendPlatformsRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    platforms: list[str] = Field(min_length=1, max_length=8)
    branding: BrandingOptions = Field(default_factory=BrandingOptions)

    @model_validator(mode='after')
    def unique_platforms(self):
        from backend.services.platform_strategy import normalize_platform_ids
        self.platforms = normalize_platform_ids(self.platforms)
        return self


class ConfirmPlan(BaseModel):
    model_config = ConfigDict(extra='forbid')
    analysis_mode: Literal['subtitle', 'visual'] | None = None
    generation_options: GenerationOptions | None = None
    plan_id: str = Field(min_length=1, max_length=100)
    goals: list[Goal] = Field(min_length=1, max_length=3)
    language: Language | None = None
    aspect: Literal['original', 'portrait', 'landscape'] | None = None
    duration: int | None = Field(default=None, ge=1)

    @model_validator(mode='after')
    def unique_goals(self):
        if len(set(self.goals)) != len(self.goals):
            raise UserFacingError('制作类型不能重复')
        return self
