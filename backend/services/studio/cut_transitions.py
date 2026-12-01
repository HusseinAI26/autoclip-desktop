"""Cut transitions that keep absolute output timestamps stable."""
from itertools import accumulate


def fade_at_cuts(scenes, durations):
    filters = []
    for index, cut in enumerate(accumulate(durations[:-1]), 1):
        scene = scenes[index]
        if scene.cut_transition not in ('black', 'white', 'flash'):
            continue
        before = min(scene.cut_transition_duration / (4 if scene.cut_transition == 'flash' else 2), durations[index - 1] / 2)
        after = min(scene.cut_transition_duration * (.75 if scene.cut_transition == 'flash' else .5), durations[index] / 2)
        if before < 1 / 30 or after < 1 / 30:
            continue
        left, right = cut - before, cut + after
        color = 'black' if scene.cut_transition == 'black' else 'white'
        filters.extend((
            f"fade=t=out:st={left:.9f}:d={before:.9f}:color={color}:enable='gte(t,{left:.9f})*lt(t,{cut:.9f})'",
            f"fade=t=in:st={cut:.9f}:d={after:.9f}:color={color}:enable='gte(t,{cut:.9f})*lt(t,{right:.9f})'",
        ))
    return filters


def wipe_graph(scenes, durations, fps, finishing_filters):
    """Blend adjacent picture handles around cuts, retaining the original cut clock."""
    windows = []
    total_frames = round(sum(durations) * fps)
    for index, cut in enumerate(accumulate(durations[:-1]), 1):
        scene = scenes[index]
        if scene.cut_transition not in ('wipe_left', 'wipe_up'):
            continue
        middle = round(cut * fps)
        before = int(min(scene.cut_transition_duration / 2, durations[index - 1] / 2) * fps)
        after = int(min(scene.cut_transition_duration / 2, durations[index] / 2) * fps)
        if min(before, after) >= 1:
            windows.append((middle - before, middle, min(middle + after, total_frames), scene.cut_transition))
    if not windows:
        return None
    graph, output, cursor, branch = [], [], 0, 0
    transitions = {'wipe_left': 'wipeleft', 'wipe_up': 'wipeup'}

    def source(start, end):
        nonlocal branch
        item = f's{branch}'
        branch += 1
        return f'[{item}]trim=start_frame={start}:end_frame={end},setpts=PTS-STARTPTS'

    def append_plain(start, end):
        name = f'part{len(output)}'
        graph.append(source(start, end) + f'[{name}]')
        output.append(f'[{name}]')

    for left, middle, right, transition in windows:
        left = max(left, cursor)
        if not left < middle < right:
            continue
        if cursor < left:
            append_plain(cursor, left)
        index = len(output)
        before, after = middle - left, right - middle
        graph.append(source(left, middle) + f',tpad=stop_mode=clone:stop={after + 1}[out{index}]')
        graph.append(source(middle, right) + f',tpad=start_mode=clone:start={before}:stop_mode=clone:stop=1[in{index}]')
        graph.append(
            f'[out{index}][in{index}]xfade=transition={transitions[transition]}:duration={(before + after) / fps:.9f}:offset=0,'
            f'trim=end_frame={before + after},setpts=PTS-STARTPTS[part{index}]'
        )
        output.append(f'[part{index}]')
        cursor = right
    if cursor < total_frames:
        append_plain(cursor, total_frames)
    split = ''.join(f'[s{i}]' for i in range(branch))
    graph.insert(0, f'[0:v]fps={fps},format=yuv444p,settb=1/{fps},setpts=N,split={branch}{split}')
    finish = ',' + ','.join(finishing_filters) if finishing_filters else ''
    graph.append(''.join(output) + f'concat=n={len(output)}:v=1:a=0{finish}[decorated]')
    return ';'.join(graph)
