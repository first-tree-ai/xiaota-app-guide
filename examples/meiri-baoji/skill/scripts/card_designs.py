"""Examples, not a style rotation. Each function accepts just the selected occasion's facts."""
import datetime as dt
import math

from card_studio import Poster
from share_card import data_url

PAPER, RED, DARK = '#fffaf0', '#ff481f', '#131416'


def medal(f):
    p = Poster('#090706', '#fcd889')
    p.image('medal', 0, 0, 1080, 1440)
    p.text(58, 95, 350, 34, 'WEEKLY', bold=True, extra='letter-spacing:6px')
    p.text(620, 95, 400, 34, f['range'], 'right')
    p.text(20, 1170, 1040, 82, f['caption'], 'center', bold=True)
    p.text(30, 1265, 1020, 46, f"已记录运动  {f['count']}  天", 'center', '#ffefcf')
    p.footer('#c7ad82')
    return p


def session(f):
    p = Poster('#102357', PAPER)
    p.text(64, 100, 655, 38, '训练单    /    任选一天' if f['flexible'] else '训练单', bold=True)
    p.text(616, 100, 400, 40, f['date'], 'right')
    p.box(64, 148, 952, 4, '#526498')
    p.text(60, 300, 960, min(104, 910 // len(f['title'])), f['title'], bold=True)
    p.box(0, 372, 1080, 240, '#d6ff42')
    p.text(53, 566, 650, 175 if f['minutes'] else 102, f['minutes'] or '自由安排', color='#102357',
           bold=True, extra='transform:skewX(-10deg)')
    if f['minutes']:
        p.text(685, 548, 319, 57, '分钟', 'right', '#102357', True)
    for i, (name, volume) in enumerate(f['rows']):
        y = 743 + 121 * i
        p.text(64, y, 91, 32, f'0{i+1}', color='#d6ff42')
        p.text(153, y, 400, 48, name, bold=True)
        p.text(550, y, 460, 34 if len(volume) > 18 else 39, volume, 'right')
        p.box(64, y + 42, 952, 2, '#455888')
    p.text(64, 1257 if f['rows'] else 804, 953, 45, f['note'], color='#d6ff42')
    p.footer('#b7c7ee', False)
    return p


def protein(f):
    p = Poster('#f6f1e4', '#1b4530')
    p.image('protein', 0, 0, 1080, 720)
    p.text(64, 834, 655, 45, '已记蛋白质  ·  估算', bold=True)
    p.text(700, 834, 314, 38, f['date'], 'right')
    lo, hi, target = f['lo'], f['hi'], f['goal']
    label = f'{lo:g}' if lo == hi else f'{lo:g}–{hi:g}'
    p.text(52, 1050, 869, min(200, 1320 // len(label)), label, bold=True)
    p.text(830, 1048, 180, 57, '克', 'right')
    for amount, fill in [(target, '#dbdecc'), (hi, '#a6b881'), (lo, '#245536')]:
        if amount:
            p.box(64, 1120, round(min(1, amount / target) * 952), 27, fill, 14)
    p.text(64, 1233, 951, 40, f'每日目标   {target:g} 克', 'right')
    p.footer('#63715e')
    return p


def sleep(f):
    p = Poster('#081124', '#fcf8ec')
    p.image('night', 0, 0, 1080, 720)
    p.box(0, 460, 1080, 260, 'linear-gradient(180deg,transparent,#081124)')
    p.text(64, 101, 760, 46, '一周睡眠', bold=True)
    p.text(64, 172, 600, 36, f['range'])
    h, m = divmod(f['average_min'], 60)
    p.text(64, 633, 923, 38, f"已记 {f['count']} 晚   /   平均", color='#cfddfd')
    p.text(55, 768, 970, 105, f'{h} 小时 {m} 分钟' if m else f'{h} 小时', bold=True)
    scale = 293 / max(9, max(h for h in f['hours'] if h is not None))
    for i, hours in enumerate(f['hours']):
        x = 71 + i * 138
        if hours is not None:
            height = round(hours * scale)
            if height:
                p.box(x + 18, 1192 - height, 78, height, 'linear-gradient(180deg,#c2e0ff,#597dd4)', 26)
            p.text(x - 10, 1162 - height, 135, 33, f'{hours:.1f}'.rstrip('0').rstrip('.'), 'center', '#d6e8ff')
        else:
            p.text(x - 10, 1162, 135, 42, '–', 'center', '#7484a3')
        p.text(x - 10, 1264, 135, 33, '一二三四五六日'[i], 'center', '#b3c2de')
    p.footer('#abbae3')
    return p


def sport_label(f):
    return (str(f['minutes']), '分钟') if f['minutes'] else (str(f['count']), '天')


def bib(f):
    p = Poster(RED, DARK)
    p.box(54, 60, 972, 1227, PAPER, 22)
    for x in [99, 944]:
        for y in [103, 1207]:
            p.box(x, y, 35, 35, RED, 20)
    p.text(130, 145, 820, 51, f['range'], 'center', bold=True, extra='letter-spacing:3px')
    p.box(54, 208, 972, 196, DARK)
    p.text(60, 365, 960, 157, 'MOVE', 'center', PAPER, True, 'transform:skewX(-12deg);letter-spacing:10px')
    number, unit = sport_label(f)
    size = min(495, 1440 // len(number))
    p.text(60, 711 + round(size * .38), 960, size, number, 'center', bold=True, extra='transform:skewX(-9deg)')
    p.text(60, 1030, 960, 49, (f.get('caption') or '本周运动') + '   /   ' + unit, 'center', bold=True)
    for i in range(18):
        for row in range(2):
            if (i + row) % 2 == 0:
                p.box(54 + 54*i, 1080 + row*54, 54, 54, DARK)
    p.footer(DARK, False)
    return p


def lanes(f):
    p = Poster('#101112', PAPER)
    p.text(62, 97, 600, 36, '运动周记', bold=True)
    p.text(650, 97, 369, 36, f['range'], 'right')
    p.text(34, 475, 310, 379, f['count'], bold=True, extra='transform:skewX(-9deg)')
    p.text(316, 459, 320, 63, '天运动', bold=True)
    if f['minutes']:
        p.text(560, 457, 450, 48, f"{f['minutes']} 分钟", 'right', '#ff7644')
    for i, active in enumerate(f['active']):
        x = 68 + i * 138
        high = 548
        p.box(x, 1253 - high, 108, high, RED if active else '#333437', 54, 'transform:skewY(-11deg)')
        p.text(x, 1198, 108, 45, '一二三四五六日'[i], 'center', PAPER if active else '#aaa9a7', True)
        if active:
            p.box(x + 34, 1282 - high, 40, 40, PAPER, 22)
    p.footer('#dfdcd5', False)
    return p


def menu(f, photo=None):
    p = Poster('#faf4e5', '#234734')
    p.text(63, 130, 660, 93, 'TABLE', bold=True, extra='letter-spacing:9px')
    p.text(706, 121, 310, 39, f['range'], 'right')
    p.box(64, 179, 952, 3, '#234734')
    p.crop(f.get('scene', 'meal'), 64, 223, 952, 913, photo)
    p.text(64, 1250, 912, 61, f.get('caption') or '一周食记', bold=True)
    if f.get('count'):
        p.text(620, 1243, 395, 42, f"记录 {f['count']} 天", 'right')
    p.box(64, 1307, 952, 3, '#234734')
    p.footer('#49634c', not photo)
    return p


def film(f, photo=None):
    p = Poster('#181613', '#ffce82')
    for i in range(15):
        for x in (25, 1006):
            p.box(x, 134 + 73*i, 48, 36, '#f7eedb', 6)
    p.text(100, 85, 600, 32, 'FOOD  DIARY    35', bold=True, extra='letter-spacing:4px')
    p.text(603, 85, 375, 33, f['range'], 'right')
    p.crop(f.get('scene', 'meal'), 99, 128, 882, 1070, photo)
    p.text(98, 1292, 855, 48, f.get('caption') or f"一周食记   /   记录 {f['count']} 天", color=PAPER)
    p.footer('#c2ae92', not photo)
    return p


def duo(f):
    p = Poster('#f3ebd9', '#4a2c19')
    p.crop('meal', 0, 0, 1080, 531)
    p.crop('dinner', 0, 904, 1080, 536)
    p.text(60, 613, 960, 36, 'MORNING      /      EVENING', 'center', extra='letter-spacing:5px')
    p.text(60, 746, 960, 86, '一周食记', 'center', bold=True)
    p.text(60, 838, 960, 39, f"{f['range']}    ·    记录 {f['count']} 天", 'center')
    p.box(0, 1220, 1080, 220, 'linear-gradient(180deg,transparent,#241405)')
    p.footer(PAPER)
    return p


def finish(f, photo=None):
    p = Poster('#081c31', PAPER)
    p.crop('finish', 0, 0, 1080, 1440, photo)
    if photo:
        p.box(0, 0, 1080, 560, 'linear-gradient(180deg,#08090cde,transparent)')
        p.box(0, 980, 1080, 460, 'linear-gradient(180deg,transparent,#08090ce8)')
    p.text(44, 119, 992, 38, f['range'], 'center', extra='letter-spacing:5px')
    p.text(35, 303, 1010, 130, '做到了', 'center', bold=True, extra='letter-spacing:14px')
    p.text(42, 418, 996, 52, f['caption'], 'center')
    p.footer(PAPER, not photo)
    return p


def standing(f):
    p = Poster('#2921bd', '#f3ff9f')
    p.text(63, 101, 555, 44, '运动量榜', bold=True)
    p.text(535, 101, 480, 40, f['period'], 'right')
    p.box(62, 167, 956, 2, '#b4b1ff')
    p.text(40, 315, 1000, 54, '当前名次', 'center', PAPER)
    digits = str(f['rank']).zfill(2)
    width = 944 // len(digits)
    for i, digit in enumerate(digits):
        x = 68 + i * width
        p.box(x + 8, 389, width - 16, 552, '#18162d', 20)
        p.text(x, 655 + min(188, width * .58), width, min(457, int(width * 1.5)), digit, 'center', bold=True)
        p.box(x + 8, 654, width - 16, 8, '#2921bd')
    p.text(64, 1166, 955, 98, f"{f['score']:g} 分", 'center', PAPER, True)
    p.box(62, 1307, 956, 2, '#b4b1ff')
    p.footer('#e5e1ff', False)
    return p


def pulse(f):
    lime = '#dcff21'
    p = Poster(lime, DARK)
    p.text(60, 108, 480, 46, '本周运动消耗', bold=True)
    p.text(534, 107, 486, 46, f['range'], 'right', bold=True)
    p.box(0, 170, 1080, 421, DARK)
    p.text(50, 454, 980, 250, 'ACTIVE', 'center', lime, True, 'transform:skewX(-13deg);letter-spacing:-9px')
    for i in range(17):
        p.box(720 + 26*i, 505, 24 - i, 90, lime, extra='transform:skewX(-24deg)')
    lo, hi = f['lo'], f['hi']
    amount = f'{lo:g}' if lo == hi else f'{lo:g}–{hi:g}'
    size = min(464, 1450 // len(amount))
    p.text(44, 825 + round(size * .38), 992, size, amount, 'center', bold=True, extra='transform:skewX(-9deg)')
    p.text(50, 1204, 980, 70, '千卡   /   估算' if f['estimated'] else '千卡', 'center', bold=True)
    p.box(64, 1290, 952, 9, DARK)
    p.footer(generated=False)
    return p


def bistro(f, photo=None):
    green, gold = '#08362c', '#c6ab72'
    p = Poster(green, '#fff5de')
    p.parts.append(f'<img src="{data_url("meal-title.svg", "svg+xml")}" '
                   'style="position:absolute;left:220px;top:44px;width:640px;height:207px"/>')
    for x in [64, 850]:
        p.box(x, 156, 166, 3, gold)
    p.box(117, 283, 846, 846, gold, 423)
    p.box(120, 286, 840, 840, green, 420)
    p.crop(f.get('scene', 'dinner' if 'count' in f else 'meal'), 137, 303, 806, 806, photo, radius=403)
    p.text(30, 1234, 1020, 51, f.get('caption') or f"一周食记   /   记录 {f['count']} 天", 'center')
    p.text(30, 1312, 1020, 36, f['range'], 'center', gold, extra='letter-spacing:4px')
    p.footer(gold, not photo)
    return p


def off(f):
    p = Poster('#47181f', '#f7e4bf')
    p.text(64, 116, 440, 42, '休息日', bold=True, extra='letter-spacing:9px')
    p.text(480, 116, 536, 42, f['date'], 'right')
    p.box(64, 162, 952, 3, '#d29e78')
    p.text(32, 366, 1016, 189, 'OFF DUTY', 'center', bold=True, extra='letter-spacing:-5px')
    p.crop('night', 64, 449, 952, 640)
    p.text(32, 1234, 1016, 56, '今晚，留给自己。', 'center')
    p.box(64, 1310, 952, 3, '#d29e78')
    p.footer('#d9ab8b')
    return p


def _day(date):
    return dt.date.fromisoformat(date).toordinal()


def _num(v):
    return f'{v:.1f}'.rstrip('0').rstrip('.')


def trend_svg(f, s, w, h, color, unit):
    """A line chart as inline SVG: faint daily readings, bold weekly averages, a dashed target."""
    left, right, top, bottom = 104, 24, 24, 62
    x0, x1 = _day(f['from']), _day(f['to'])
    values = [v for _, v in s['points']] + ([s['goal']] if s['goal'] is not None else [])
    lo, hi = min(values), max(values)
    pad = max((hi - lo) * .15, .5 if unit == '公斤' else .3)
    lo, hi = lo - pad, hi + pad
    raw = (hi - lo) / 3
    p10 = 10 ** math.floor(math.log10(raw))
    step = next(m * p10 for m in (1, 2, 2.5, 5, 10) if m * p10 >= raw)
    lo, hi = math.floor(lo / step) * step, math.ceil(hi / step) * step
    X = lambda d: left + (w - left - right) * (min(max(d, x0), x1) - x0) / (x1 - x0)
    Y = lambda v: top + (h - top - bottom) * (hi - v) / (hi - lo)
    out = [f'<svg width="{w}" height="{h}" viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg">']
    v = lo
    while v <= hi + step / 2:
        out.append(f'<line x1="{left}" x2="{w - right}" y1="{Y(v):.1f}" y2="{Y(v):.1f}" stroke="#d9e3dc" stroke-width="2"/>'
                   f'<text x="{left - 18}" y="{Y(v) + 10:.1f}" text-anchor="end" font-size="28" fill="#6f817b">{_num(v)}</text>')
        v += step
    for date, anchor in ((f['from'], 'start'), (f['to'], 'end')):
        label = str(int(date[5:7])) + '/' + str(int(date[8:]))
        out.append(f'<text x="{X(_day(date)):.1f}" y="{h - 14}" text-anchor="{anchor}" font-size="28" fill="#6f817b">{label}</text>')
    if s['goal'] is not None:
        y = Y(s['goal'])
        # The label goes on the side of the line away from the latest reading.
        label_y = y + 38 if s['latest'] >= s['goal'] else y - 14
        out.append(f'<line x1="{left}" x2="{w - right}" y1="{y:.1f}" y2="{y:.1f}" stroke="#c17b35" stroke-width="4" stroke-dasharray="16 12"/>'
                   f'<text x="{w - right}" y="{label_y:.1f}" text-anchor="end" font-size="28" fill="#c17b35">目标 {_num(s["goal"])}</text>')
    daily = ' '.join(f'{X(_day(d)):.1f},{Y(v):.1f}' for d, v in s['points'])
    out.append(f'<polyline points="{daily}" fill="none" stroke="{color}" stroke-opacity="0.35" stroke-width="3"/>')
    out += [f'<circle cx="{X(_day(d)):.1f}" cy="{Y(v):.1f}" r="6" fill="{color}" fill-opacity="0.45"/>' for d, v in s['points']]
    mid = lambda d: left + (w - left - right) * ((max(_day(d), x0) + min(_day(d) + 6, x1)) / 2 - x0) / (x1 - x0)
    if len(s['weeks']) > 1:
        avg = ' '.join(f'{mid(d):.1f},{Y(v):.1f}' for d, v in s['weeks'])
        out.append(f'<polyline points="{avg}" fill="none" stroke="{color}" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>')
    out += [f'<circle cx="{mid(d):.1f}" cy="{Y(v):.1f}" r="10" fill="#ffffff" stroke="{color}" stroke-width="6"/>' for d, v in s['weeks']]
    return ''.join(out) + '</svg>'


def trend(f):
    """Owner-only: never offered as a share image."""
    p = Poster('#f4f7f2', '#163930')
    p.text(64, 108, 520, 46, '身体趋势', bold=True)
    p.text(500, 106, 516, 38, f['range'], 'right')
    p.box(64, 154, 952, 3, '#163930')
    blocks = [(k, *meta) for k, meta in (('kg', ('体重', '公斤', '#0a765c')), ('body_fat_pct', ('体脂率', '%', '#55709b')))
              if k in f['series']]
    height = 1100 // len(blocks)
    for i, (key, name, unit, color) in enumerate(blocks):
        s = f['series'][key]
        top = 190 + i * height
        p.text(64, top + 52, 400, 38, name, color='#5e716c', bold=True)
        latest = _num(s['latest'])
        p.text(64, top + 168, 640, 112, latest, bold=True)
        p.text(80 + 64 * len(latest), top + 166, 200, 44, unit, bold=True)
        c = s['change']
        diff = '区间内持平' if c == 0 else ('区间内 ↓ ' if c < 0 else '区间内 ↑ ') + _num(abs(c)) + (' 个百分点' if unit == '%' else ' ' + unit)
        p.text(560, top + 160, 456, 40, diff, 'right', color)
        chart_h = height - 230
        p.parts.append(f'<div style="position:absolute;left:44px;top:{top + 200}px;display:flex">'
                       f'{trend_svg(f, s, 992, chart_h, color, unit)}</div>')
    p.text(64, 1318, 952, 28, '细点为每天，粗线为周平均' + ('，虚线为目标' if any(f['series'][k]['goal'] is not None for k in f['series']) else ''), color='#6f817b')
    p.footer('#6f817b', False)
    return p


# Input scope is fixed per example. A style cannot switch a private source to a public one.
designs = {
    'finish': ('medal', finish), 'standing': ('standing', standing),
    'medal': ('medal', medal), 'session': ('session', session), 'sleep': ('sleep', sleep),
    'protein': ('protein', protein), 'bib': ('run', bib), 'lanes': ('run', lanes),
    'menu': ('meal', menu), 'film': ('meal', film), 'duo': ('meal', duo),
    'pulse': ('burn', pulse), 'bistro': ('meal', bistro), 'off': ('rest', off),
    'trend': ('body', trend),
}
