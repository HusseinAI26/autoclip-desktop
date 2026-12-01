"""Output canvas shared by the editor artwork route and the video renderer."""

from backend.core.failure_codes import UserFacingError


def dimensions(draft, info):
    size = draft.canvas_size or {
        'portrait': (1080, 1920), 'landscape': (1920, 1080),
    }.get(draft.aspect, (info.get('width'), info.get('height')))
    if not all(size):
        raise UserFacingError('Could not read the video dimensions.')
    return tuple(int(value) // 2 * 2 for value in size)


def video_scale(scene):
    return scene.video_scale_x or scene.video_scale, scene.video_scale_y or scene.video_scale


def needs_decoration(draft, scene):
    return (
        draft.canvas_size is not None or draft.canvas_background.upper() != '#000000'
        or scene.video_mask != 'none' or scene.video_effect != 'none'
        or scene.video_x != 0 or scene.video_y != 0 or video_scale(scene) != (1, 1) or scene.video_rotation != 0
        or scene.video_opacity != 1 or scene.video_blend != 'normal'
    )


def decorate_picture(graph, draft, scene):
    """Apply video properties before the title and caption layers."""
    background = '0x' + draft.canvas_background[1:]
    graph = graph.replace(':(ow-iw)/2:(oh-ih)/2:color=black', f':(ow-iw)/2:(oh-ih)/2:color={background}')
    filters = []
    if scene.video_effect != 'none':
        end = scene.video_effect_end if scene.video_effect_end is not None else scene.end - scene.start
        enabled = f":enable='gte(t,{scene.video_effect_start:.6f})*lt(t,{end:.6f})'"
        if scene.video_effect == 'negative':
            effect = 'format=gbrp,negate,format=yuv420p'
        elif scene.video_effect == 'blur':
            effect = f"boxblur=luma_radius='min(w,h)*{scene.video_blur / 100:.6f}':luma_power=2{enabled}"
        else:
            effect = f'hue=s={scene.video_saturation:.6f}{enabled}'
        sections = graph.split('[0:v]')
        count = len(sections) - 1
        labels = [f'[negsrc{i}]' for i in range(count)]
        split = f',split={count}' if count > 1 else ''
        graph = (f'[0:v]{effect}{split}{"".join(labels)};'
                 + sections[0] + ''.join(label + section for label, section in zip(labels, sections[1:])))
    if scene.video_mask != 'none':
        vertical = '.12' if scene.video_mask == 'cinema' else '.08'
        boxes = [('0', '0', 'iw', f'ih*{vertical}'), ('0', f'ih*(1-{vertical})', 'iw', f'ih*{vertical}+1')]
        if scene.video_mask == 'inset':
            boxes.extend([('0', '0', 'iw*.08', 'ih'), ('iw*.92', '0', 'iw*.08+1', 'ih')])
        filters.extend(f'drawbox=x={x}:y={y}:w={w}:h={h}:c={background}:t=fill' for x, y, w, h in boxes)
    if scene.video_blend == 'multiply':
        channels = tuple(int(draft.canvas_background[index:index + 2], 16) for index in (1, 3, 5))
        multiply = ':'.join(f'{channel}=val*{value}/255' for channel, value in zip('rgb', channels))
        graph = graph.removesuffix('[base]') + f'[blendpicture];[blendpicture]format=rgba,lutrgb={multiply}[base]'
    scale_x, scale_y = video_scale(scene)
    if (scene.video_x or scene.video_y or (scale_x, scale_y) != (1, 1) or scene.video_rotation or
            scene.video_opacity != 1):
        opacity = scene.video_opacity
        rotate = (
            f"rotate={scene.video_rotation:.8f}*PI/180:ow='ceil(hypot(iw,ih)/2)*2':"
            f"oh='ceil(hypot(iw,ih)/2)*2':c=none,"
            if scene.video_rotation else ''
        )
        graph = (
            graph.removesuffix('[base]') +
            f'[picture];[picture]split=2[canvassource][moving];'
            f'[canvassource]drawbox=c={background}:t=fill[canvasfill];'
            f'[moving]scale=trunc(iw*{scale_x:.8f}/2)*2:trunc(ih*{scale_y:.8f}/2)*2,setsar=1,format=rgba,'
            f'{rotate}colorchannelmixer=aa={opacity:.8f}[movingrgba];'
            f'[canvasfill][movingrgba]overlay=x=(W-w)/2+W*{scene.video_x:.8f}:'
            f'y=(H-h)/2+H*{scene.video_y:.8f}:shortest=1[base]'
        )
    if filters:
        graph = graph.removesuffix('[base]') + '[canvaspicture];[canvaspicture]' + ','.join(filters) + '[base]'
    return graph


def graphic_filter(graph, graphic):
    box = (f'x=iw*{graphic.x:.8f}:y=ih*{graphic.y:.8f}:'
           f'w=iw*{graphic.width:.8f}:h=ih*{graphic.height:.8f}')
    fill = f'drawbox={box}:color=0x{graphic.fill[1:]}:t=fill'
    if graphic.stroke_width:
        fill += f',drawbox={box}:color=0x{graphic.stroke[1:]}:t=max(1\\,iw*{graphic.stroke_width:.8f})'
    return graph.removesuffix('[base]') + f'[pictureforgraphic];[pictureforgraphic]{fill}[base]'
