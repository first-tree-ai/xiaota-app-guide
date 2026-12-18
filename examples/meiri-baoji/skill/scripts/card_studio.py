"""Small, local poster toolkit. Run from the skill directory.

python3 scripts/card_studio.py medal card.png < week.json
python3 scripts/card_studio.py bib --facts < week.json
"""
import argparse
import datetime as dt
import json
import math
import sys

from _common import FONTS, esc, read_spec, render_html
from share_card import background, data_url, facts as week_facts, single, week_days

W, H = 1080, 1440
ART = {'finish', 'medal', 'meal', 'dinner', 'protein', 'run', 'strength', 'night'}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def number(v):
    return type(v) in (float, int) and math.isfinite(v) and v >= 0


def burn(week):
    sport = week_facts(week)
    activity = week['activity']
    kcal = activity['active_kcal']
    lo, hi = kcal['min'], kcal['max']
    require(number(lo) and number(hi) and lo <= hi and type(activity['workouts']) is int
            and kcal['recorded'] == activity['workouts'] >= sport['count'], 'need complete workout energy')
    return {'range': sport['range'], 'lo': lo, 'hi': hi, 'estimated': lo != hi or kcal['estimated'] is True}


def rest(day):
    date = dt.date.fromisoformat(day['date'])
    sessions = day['sessions']
    require(len(sessions) == 1 and sessions[0]['type'] == 'rest' and sessions[0]['date'] == day['date']
            and not any(c['kind'] == 'workout' for c in day['checkins']), 'need a planned rest day')
    return {'date': date.strftime('%Y.%m.%d')}


def milestone(week):
    """Count actual dates, never a plan item. Don't use today's goal to award an old week."""
    sport = week_facts(week)
    days = week['days']
    today = dt.date.fromisoformat(week.get('as_of', '')).isoformat()
    require(days[0]['date'] <= today <= days[-1]['date'], 'need the current week')
    require(not any(d['date'] > today and active for d, active in zip(days, sport['active'])), 'future workout')
    activity = week.get('activity') or {}
    kcal = activity.get('active_kcal') or {}
    goal = kcal.get('goal')
    if goal is not None:
        energy = burn(week)
        require(number(goal) and goal > 0 and energy['lo'] >= goal and not energy['estimated']
                and kcal.get('comparison') == 'reached' and kcal.get('estimated') is False,
                'uncertain, incomplete or unmet weekly energy goal')
        caption = '本周运动消耗达标'
    else:
        target = week.get('plan_days')
        require(type(target) is int and 1 <= target <= sport['count'], 'no confirmed weekly day goal reached')
        caption = '本周运动天数达标'
    return {'range': sport['range'], 'count': sport['count'], 'caption': caption}


def protein(day):
    nutrient = day['nutrition']
    p = nutrient['protein']
    lo, hi, target = p['min'], p['max'], p['goal']
    require(number(lo) and number(hi) and lo <= hi and number(target) and target > 0, 'need protein and goal')
    require(p['recorded'] == nutrient['meals'] and p['recorded'] > 0, 'partial protein coverage')
    return {'date': dt.date.fromisoformat(day['date']).strftime('%m.%d'), 'lo': lo, 'hi': hi, 'goal': target}


def nights(week):
    days = week_days(week)
    readings = []
    for day in days:
        sleep = day.get('recovery') or {}
        h = sleep.get('hours')
        readings.append(h if number(h) and h <= 24 and not sleep.get('multiple_readings') else None)
    known = [n for n in readings if n is not None]
    require(len(known) >= 2, 'need two nights to compare')
    return {'range': days[0]['date'][5:].replace('-', '.') + ' – ' + days[-1]['date'][5:].replace('-', '.'),
            'hours': readings, 'average_min': math.floor(sum(known) * 60 / len(known) + .5), 'count': len(known)}


def training(day, key):
    """An owner-only cue sheet for a specific pending occurrence. Do not truncate instructions."""
    date = dt.date.fromisoformat(day['date'])
    items = [s for s in day['sessions'] if s.get('key') == key and key and not s.get('logged_on')
             and s.get('type') != 'rest' and s['date'] <= day['date'] <= s.get('until', s['date'])]
    require(len(items) == 1, 'choose a pending session from get_day')
    s = items[0]
    rows = []
    for m in s.get('movements', []):
        require(len(m['name']) <= 8 and not m.get('note'), 'use the full plan for long instructions')
        fields = [str(m[k]) + u for k, u in [('kg', ' kg'), ('sets', ' 组'), ('reps', ' 次'), ('seconds', ' 秒')]
                  if m.get(k) is not None]
        volume = ' · '.join(fields)
        require(len(volume) <= 22, 'use the full plan for long sets')
        rows.append([m['name'], volume])
    note = s.get('detail', '')
    require(len(s['title']) <= 12 and len(rows) <= 4 and len(note) <= 20 and (rows or note),
            'use the full plan for detailed instructions')
    require(not any('\n' in v or '\r' in v for v in [s['title'], note, *(r[0] for r in rows)]), 'multiline instruction')
    when = date.strftime('%m.%d')
    if s.get('until'):
        when = ' – '.join(dt.date.fromisoformat(s[k]).strftime('%m.%d') for k in ('date', 'until'))
    return {'date': when, 'title': s['title'], 'minutes': s.get('minutes'),
            'rows': rows, 'note': note, 'flexible': bool(s.get('until'))}


def standing(board):
    require(board.get('mode') == 'activity' and board.get('scoring') == 'sum_met_minutes', 'need activity ranking')
    own = [r for r in board['entries'] if r.get('me') is True]
    require(len(own) == 1, 'no personal entry')
    rank = own[0].get('rank')
    points = own[0].get('score')
    require(type(rank) is int and 1 <= rank <= len(board['entries']) and number(points), 'invalid ranking')
    require(board.get('period') in ('day', 'week'), 'unknown period')
    weekly = board['period'] == 'week'
    date = dt.date.fromisoformat(board['cycle_start' if weekly else 'date']).strftime('%m.%d')
    return {'rank': rank, 'score': points, 'period': date + (' 起  /  周榜' if weekly else '  /  日榜')}


def body(trend):
    """Owner-only weight and body fat from get_body_trend. Only dated numbers and targets pass, two days at least."""
    start, end = (dt.date.fromisoformat(trend[k]) for k in ('from', 'to'))
    require(start < end, 'need a date range')
    series = {}
    for metric, goal_key in (('kg', 'weight_goal'), ('body_fat_pct', 'body_fat_goal')):
        points = [[dt.date.fromisoformat(p['date']).isoformat(), p[metric]] for p in trend['points']
                  if number(p.get(metric))]
        require(all(start.isoformat() <= d <= end.isoformat() for d, _ in points), 'reading outside the range')
        if len(points) < 2:
            continue
        weeks = [[dt.date.fromisoformat(w['week_start']).isoformat(), w[metric]] for w in trend.get('weeks', [])
                 if number(w.get(metric))]
        goal = (trend.get('targets') or {}).get(goal_key)
        series[metric] = {'points': points, 'weeks': weeks, 'goal': goal if number(goal) and goal > 0 else None,
                          'latest': points[-1][1], 'change': round(points[-1][1] - points[0][1], 1)}
    require(series, 'need two days of weight or body fat')
    return {'from': start.isoformat(), 'to': end.isoformat(),
            'range': start.strftime('%Y.%m.%d') + ' – ' + end.strftime('%m.%d'), 'series': series}


def extract(kind, source, record_id=None, key=None):
    """Only this step needs a day or week. A new design should receive the resulting dict."""
    require(isinstance(source, dict), 'expected a day or week object')
    require(key is None or kind == 'session', 'only session accepts --key')
    if kind in ('run', 'meal'):
        return week_facts(source, kind) if record_id is None else single(source, kind, record_id)
    require(record_id is None, 'only meal or run accepts --id')
    if kind == 'session':
        return training(source, key)
    return {'standing': standing, 'medal': milestone, 'protein': protein, 'sleep': nights,
            'burn': burn, 'rest': rest, 'body': body}[kind](source)


class Poster:
    """Positions are pixels. Text uses a baseline, with a choice of left / center / right."""
    def __init__(self, background, ink):
        self.ink = ink
        self.parts = [f'<div style="position:relative;display:flex;width:{W}px;height:{H}px;'
                      f'background:{background};font-family:{FONTS};line-height:1">']

    def box(self, x, y, w, h, fill, radius=0, extra=''):
        self.parts.append(f'<div style="position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px;'
                          f'background:{fill};border-radius:{radius}px;{extra}"></div>')

    def text(self, x, baseline, w, size, text, align='left', color=None, bold=False, extra=''):
        justify = {'left': 'flex-start', 'center': 'center', 'right': 'flex-end'}[align]
        self.parts.append(f'<div style="position:absolute;display:flex;left:{x}px;top:{round(baseline - size * .936)}px;'
                          f'width:{w}px;height:{size + 6}px;justify-content:{justify};font-size:{size}px;'
                          f'color:{color or self.ink};font-weight:{700 if bold else 400};{extra}">{esc(text)}</div>')

    def image(self, name, x, y, w, h):
        require(name in ART, 'use bundled artwork')
        url = data_url(name + '.webp', 'webp')
        self.parts.append(f'<img src="{url}" style="position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px" />')

    def crop(self, name, x, y, w, h, photo=None, radius=0):
        # Clip the photograph without stretching and keep the focal point centred.
        aspect = 1.5 if name in ('night', 'protein') else .75
        width, height = max(w, round(h * aspect)), max(h, round(w / aspect))
        self.parts.append(f'<div style="position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px;'
                          f'overflow:hidden;border-radius:{radius}px">')
        if photo:
            url = background(name, photo)
            self.parts.append(f'<img src="{url}" style="position:absolute;left:{(w-width)//2}px;top:{(h-height)//2}px;width:{width}px;height:{height}px" />')
        else:
            self.image(name, (w - width) // 2, (h - height) // 2, width, height)
        self.parts.append('</div>')

    def footer(self, color=None, generated=True):
        self.text(64, 1380, 520, 30, '小塔   /   每日薄肌', color=color)
        if generated:
            self.text(795, 1380, 220, 26, 'AI 配图', 'right', color=color)

    def html(self):
        return ''.join(self.parts) + '</div>'

    def save(self, path):
        render_html(self.html(), path, W, H)


if __name__ == '__main__':
    from card_designs import designs
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind', choices=sorted(designs))
    parser.add_argument('output', nargs='?')
    parser.add_argument('--id', type=int)
    parser.add_argument('--key')
    parser.add_argument('--photo', help='explicitly approved local photo, for menu/film/bistro/finish only')
    parser.add_argument('--facts', action='store_true', help='print the minimum fields as JSON for a custom layout')
    args = parser.parse_args()
    if bool(args.output) == args.facts:
        parser.error('choose an output PNG or --facts')
    try:
        require(not args.photo or (args.kind in ('menu', 'film', 'bistro', 'finish') and not args.facts), 'photo not accepted here')
        kind, design = designs[args.kind]
        require(not (args.kind in ('duo', 'lanes') and args.id is not None), 'weekly layout only')
        data = extract(kind, read_spec([sys.argv[0], '-'], __doc__), args.id, args.key)
        if args.facts:
            print(json.dumps(data, ensure_ascii=False))
        else:
            poster = design(data, photo=args.photo) if args.photo else design(data)
            poster.save(args.output)
            print('OK', args.output)
    except (AttributeError, KeyError, ValueError, TypeError, OverflowError, OSError) as error:
        sys.exit('NOT_ENOUGH_DATA: ' + str(error))
