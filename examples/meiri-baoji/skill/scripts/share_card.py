"""Render a weekly poster from get_week, or one recorded event from get_day with --id.

python3 scripts/share_card.py card.png [input.json | -] [run | meal] [--id ID] [--photo approved-local-photo]
"""
import argparse
import base64
import datetime as dt
from pathlib import Path
import sys

from _common import FONTS, read_spec, render_html, require_pillow

ASSETS = Path(__file__).resolve().parents[1] / 'assets'


def week_days(week):
    """Read only the fields needed on the selected poster. No identity, free text or photos."""
    days = week.get('days') if isinstance(week, dict) else None
    if not isinstance(days, list) or len(days) != 7:
        raise ValueError('need a theme and seven days')
    if not all(isinstance(day, dict) and isinstance(day.get('date'), str) for day in days):
        raise ValueError('missing date')
    start = dt.date.fromisoformat(days[0]['date'])
    for i, day in enumerate(days):
        if start.weekday() != 0 or day['date'] != (start + dt.timedelta(days=i)).isoformat():
            raise ValueError('need seven days from Monday')
    return days


def facts(week, theme='run'):
    if theme not in ('run', 'meal'):
        raise ValueError('invalid theme')
    days = week_days(week)
    start = dt.date.fromisoformat(days[0]['date'])
    result = {'range': f'{start:%m.%d} – {start + dt.timedelta(days=6):%m.%d}'}
    if theme == 'meal':
        count = sum(type(d.get('meals')) is int and d['meals'] > 0 for d in days)
        if not count:
            raise ValueError('no meals recorded')
        return {**result, 'count': count}
    active = [d.get('trained') is True for d in days]
    if not any(active):
        raise ValueError('no workouts recorded')
    times = [d.get('minutes') or 0 for d, done in zip(days, active) if done]
    if any(type(n) is not int or n < 0 for n in times):
        raise ValueError('invalid minutes')
    activity = week.get('activity') or {}
    complete = activity.get('minutes_recorded') == activity.get('workouts') and all(times)
    return {**result, 'active': active, 'count': sum(active), 'minutes': sum(times) if complete else 0}


def single(day, theme, record_id):
    if not isinstance(day, dict) or not isinstance(day.get('checkins'), list):
        raise ValueError('need a get_day result')
    date = dt.date.fromisoformat(day.get('date', ''))
    kind = 'meal' if theme == 'meal' else 'workout'
    item = next((row for row in day['checkins'] if isinstance(row, dict) and row.get('kind') == kind
                 and row.get('id') == record_id and row.get('date') == date.isoformat()), None)
    if not item or not isinstance(item.get('data'), dict):
        raise ValueError('no matching record')
    result = {'range': date.strftime('%Y.%m.%d')}
    if theme == 'meal':
        label = item.get('label')
        if isinstance(label, str) and label.startswith(('晚餐', '晚饭')):
            return {**result, 'caption': '晚餐', 'scene': 'dinner'}
        return {**result, 'caption': label if label in ('早餐', '午餐', '早午餐', '加餐') else '餐桌日记'}
    minutes = item['data'].get('minutes')
    if type(minutes) is not int or not 1 <= minutes <= 1440:
        raise ValueError('workout duration not recorded')
    # Only the recorded sport or label may identify the exercise. The plan could be different.
    sport = str(item['data'].get('sport') or item.get('label') or '')
    if sport == 'strength' or any(t in sport for t in ('力量', '举重')):
        return {**result, 'minutes': minutes, 'caption': '力量训练', 'scene': 'strength'}
    return {**result, 'minutes': minutes, 'caption': '训练打卡'}


def data_url(filename, mime):
    return 'data:image/' + mime + ';base64,' + base64.b64encode((ASSETS / filename).read_bytes()).decode()


def background(theme, photo):
    if not photo:
        return data_url(theme + '.webp', 'webp')
    # A photo is accepted only as a separate, deliberate local input, never from week JSON.
    require_pillow()
    from PIL import Image, ImageOps
    from io import BytesIO
    with Image.open(photo) as image:
        frame = ImageOps.fit(ImageOps.exif_transpose(image).convert('RGB'), (1080, 1440))
        frame.info.clear()
        out = BytesIO()
        frame.save(out, 'JPEG', quality=90)
        return 'data:image/jpeg;base64,' + base64.b64encode(out.getvalue()).decode('ascii')


def postcard(info, theme='run', photo=None):
    def box(x, y, w, h, style, inner=''):
        return (f'<div style="position:absolute;display:flex;left:{x}px;top:{y}px;width:{w}px;'
                f'height:{h}px;{style}">{inner}</div>')

    def label(x, baseline, w, size, text, align='flex-start', weight=500, color='#fff9ef', extra=''):
        return box(x, round(baseline - size * .936), w, size + 4,
                   f'justify-content:{align};font-size:{size}px;font-weight:{weight};color:{color};{extra}', text)

    def image(src, x, y, w, h):
        return f'<img src="{src}" style="position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px" />'

    sport = theme == 'run'
    title = data_url(theme + '-title.svg', 'svg+xml')
    top = '0.7' if photo else '0.25'
    fade = 'transparent 55%,rgba(7,6,7,0.98)' if sport else 'transparent 72%,rgba(22,12,6,0.9)'
    content = [
        f'<div style="position:relative;display:flex;width:1080px;height:1440px;background:#101010;font-family:{FONTS};line-height:1">',
        image(background(info.get('scene', theme), photo), 0, 0, 1080, 1440),
        box(0, 0, 1080, 1440, f'background-image:linear-gradient(180deg,rgba(0,0,0,{top}),transparent 28%,{fade})'),
    ]
    count = info.get('count')
    caption = info.get('caption')
    if sport:
        minutes = info['minutes']
        number = str(minutes or count)
        size = min(330, 1110 // len(number))
        width = round(len(number) * size * .59)
        content += [
            image(title, 58, 62, 478, 136),
            label(570, 99, 446, 39, info['range'], 'flex-end', 700),
            label(56, 1166, width + 30, size, number, weight=700, extra='transform:skewX(-11deg) scaleX(0.8)'),
            label(77 + round(.90 * width), 1163, 135, 58, '分钟' if minutes else '天', weight=700),
            label(725, 1163, 289, 43, caption or (f'本周运动  {count}  天' if minutes else '本周运动'), 'flex-end', 700),
        ]
        if caption:
            content.append(box(62, 1250, 956, 14, 'background:#ff3e24;transform:skewX(-16deg)'))
        for i, day in enumerate('一二三四五六日' if not caption else ''):
            x = 62 + i * 138
            fill = '#ff3e24' if info['active'][i] else 'rgba(255,255,255,.3)'
            content.append(box(x, 1221, 122, 17, f'background:{fill};transform:skewX(-16deg)'))
            content.append(label(x, 1290, 122, 31, day, 'center', 700))
    else:
        content += [
            image(title, 256, 66, 622, 201),
            label(62, 1264, 610, 46, caption or f'一周食记   /   记录 {count} 天'),
            label(700, 1264, 315, 41, info['range'], 'flex-end', 400),
            box(62, 1310, 956, 2, 'background:rgba(255,249,239,.53)'),
        ]
    content.append(label(62, 1381, 460, 32, '小塔   /   每日薄肌'))
    if not photo:
        content.append(label(800, 1381, 215, 26, 'AI 配图', 'flex-end', 400, '#ddd7cd'))
    return ''.join(content) + '</div>'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output')
    parser.add_argument('input', nargs='?', default='-')
    parser.add_argument('theme', choices=['run', 'meal'], nargs='?', default='run')
    parser.add_argument('--id', type=int)
    parser.add_argument('--photo')
    args = parser.parse_args()
    try:
        data = read_spec([sys.argv[0], args.output, args.input], __doc__)
        info = facts(data, args.theme) if args.id is None else single(data, args.theme, args.id)
        page = postcard(info, args.theme, args.photo)
    except (ValueError, TypeError, OSError, OverflowError) as e:
        sys.exit('NOT_ENOUGH_DATA: ' + str(e))
    render_html(page, args.output, 1080, 1440)
    print('OK', args.output)
