"""Fixtures are synthetic MCP result objects. No external renderer or account needed."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'skill/scripts'
sys.path.insert(0, str(SCRIPTS))
from card_designs import designs
from card_studio import body, extract, milestone, nights, protein, standing, training


class StudioTest(unittest.TestCase):
    def setUp(self):
        self.days = [{'date': f'2026-12-{n:02d}'} for n in range(7, 14)]
        self.days[0].update(trained=True, minutes=30, meals=2, recovery={'hours': 7})
        self.days[1].update(trained=True, minutes=25, recovery={'hours': 6.5})
        self.week = {'days': self.days, 'as_of': '2026-12-09', 'plan_days': 2, 'body': 'private',
                     'photos': ['private.jpg'], 'nickname': 'private'}
        self.day = {'date': '2026-12-09', 'checkins': [], 'sessions': [], 'body': 'private',
                    'nutrition': {'meals': 2, 'protein': {'min': 41, 'max': 56, 'goal': 90, 'recorded': 2}}}
        self.board = {'mode': 'activity', 'scoring': 'sum_met_minutes', 'date': self.day['date'], 'period': 'day',
                      'entries': [{'rank': 1, 'score': 340, 'display_name': 'private'},
                                  {'rank': 2, 'score': 120, 'me': True, 'display_name': 'private'}]}
        self.trend = {'from': '2026-11-20', 'to': '2026-12-18', 'nickname': 'private', 'body': 'private',
                      'points': [{'date': '2026-11-21', 'kg': 70.2, 'body_fat_pct': 25, 'note': 'private'},
                                 {'date': '2026-12-02', 'kg': 69.5, 'body_fat_pct': None},
                                 {'date': '2026-12-16', 'kg': 69.1, 'body_fat_pct': None}],
                      'weeks': [{'week_start': '2026-11-16', 'kg': 70.2, 'body_fat_pct': 25},
                                {'week_start': '2026-11-30', 'kg': 69.5, 'body_fat_pct': None},
                                {'week_start': '2026-12-14', 'kg': 69.1, 'body_fat_pct': None}],
                      'targets': {'weight_goal': 68, 'body_fat_goal': None}}
        self.session = {'date': '2026-12-08', 'until': '2026-12-12', 'key': 'a', 'title': '上肢<组>',
                        'type': 'strength', 'movements': [{'name': '卧推', 'sets': 3, 'reps': 8, 'kg': 20}]}

    def energy(self):
        k = {'min': 400, 'max': 400, 'goal': 380, 'recorded': 2, 'estimated': False, 'comparison': 'reached'}
        self.week['activity'] = {'active_kcal': k, 'workouts': 2, 'minutes_recorded': 2}
        return k

    def test_milestones_count_days_not_scores_or_plans(self):
        self.assertEqual(milestone(self.week)['caption'], '本周运动天数达标')
        self.week.update(plan_days=3, sessions=[self.session], stats={'avg_score': 100})
        with self.assertRaises(ValueError):
            milestone(self.week)
        self.week['plan_days'] = 2
        for date in ['2026-12-14', '2026-12-07', '2026-11-30']:
            self.week['as_of'] = date
            with self.assertRaises(ValueError):
                milestone(self.week)

    def test_no_celebration_on_estimates_partial_or_unmet_energy(self):
        self.energy()
        self.assertEqual(milestone(self.week), {'caption': '本周运动消耗达标', 'range': '12.07 – 12.13', 'count': 2})
        for patch in [{'min': 300}, {'max': 420}, {'estimated': True}, {'recorded': 1},
                      {'comparison': 'uncertain'}, {'comparison': None}, {'goal': 401}]:
            self.energy().update(patch)
            with self.assertRaises(ValueError, msg=patch):
                milestone(self.week)
        self.energy().update(recorded=1)
        with self.assertRaises(ValueError):
            extract('burn', self.week)

    def test_private_data_is_not_shared_with_a_custom_layout(self):
        self.energy()
        self.week['activity']['minutes_recorded'] = 1
        out = subprocess.run([sys.executable, str(SCRIPTS / 'card_studio.py'), 'bib', '--facts'],
                             input=json.dumps(self.week), text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(out.stdout), {'range': '12.07 – 12.13', 'minutes': 0, 'count': 2,
                                                 'active': [True, True, False, False, False, False, False]})
        self.assertEqual(extract('meal', self.week), {'range': '12.07 – 12.13', 'count': 1})
        self.assertEqual(standing(self.board), {'rank': 2, 'score': 120, 'period': '12.09  /  日榜'})
        self.board['entries'][1]['me'] = False
        with self.assertRaises(ValueError):
            standing(self.board)

    def test_only_the_actual_sport_reaches_the_card(self):
        self.day.update(sessions=[self.session], checkins=[{'kind': 'workout', 'date': self.day['date'],
                        'session_key': 'a', 'data': {'sport': '游泳', 'minutes': 26}, 'id': 3}])
        self.assertEqual(extract('run', self.day, 3), {'range': '2026.12.09', 'minutes': 26, 'caption': '训练打卡'})

    def test_one_occurrence_never_drop_an_instruction(self):
        self.day['sessions'] = [self.session]
        self.assertEqual(training(self.day, 'a')['date'], '12.08 – 12.12')
        for patch in [{'logged_on': '2026-12-08'}, {'movements': self.session['movements'] * 5},
                      {'detail': '不要丢掉长说明' * 4}, {'type': 'rest'}, {'date': '2026-12-11'}]:
            self.day['sessions'] = [{**self.session, **patch}]
            with self.assertRaises(ValueError):
                training(self.day, 'a')
        with self.assertRaises(ValueError):
            extract('rest', self.day)

    def test_missing_nights_and_missing_protein(self):
        self.days[2]['recovery'] = {'multiple_readings': True, 'hours': 9}
        self.assertEqual(nights(self.week)['average_min'], 405)
        self.assertIsNone(nights(self.week)['hours'][2])
        self.days[0].pop('recovery')
        with self.assertRaises(ValueError):
            nights(self.week)
        self.day['nutrition']['meals'] = 3
        with self.assertRaises(ValueError):
            protein(self.day)

    def test_all_designs_use_only_the_selected_fields(self):
        self.energy()
        self.assertEqual(len(designs), 15)
        for name, (kind, design) in designs.items():
            with self.subTest(name=name):
                src, key = self.week, None
                if kind == 'standing':
                    src = self.board
                if kind == 'body':
                    src = self.trend
                if kind in ('session', 'protein', 'rest'):
                    src = self.day
                if kind == 'session':
                    self.day['sessions'] = [self.session]
                    key = 'a'
                if kind == 'rest':
                    self.day['sessions'] = [{'type': 'rest', 'date': self.day['date']}]
                page = design(extract(kind, src, key=key)).html()
                self.assertIn('1080px;height:1440px', page)
                self.assertNotIn('private', page)
                self.assertNotIn('https://', page)
                if kind == 'session':
                    self.assertIn('上肢&lt;组&gt;', page)
                if kind == 'rest':
                    self.day['checkins'].append({'kind': 'workout'})
                    with self.assertRaises(ValueError):
                        extract(kind, self.day)


class BodyTrendTest(unittest.TestCase):
    setUp = StudioTest.setUp

    def test_only_dated_numbers_and_targets_reach_the_card(self):
        f = body(self.trend)
        self.assertEqual(list(f['series']), ['kg'])  # one body-fat reading is not a trend
        self.assertEqual(f['series']['kg']['change'], -1.1)
        self.assertEqual(f['series']['kg']['goal'], 68)
        self.assertEqual(f['range'], '2026.11.20 – 12.18')
        self.assertNotIn('private', json.dumps(f))
        page = designs['trend'][1](f).html()
        self.assertIn('目标 68', page)
        self.assertNotIn('体脂率', page)
        self.assertNotIn('AI 配图', page)

    def test_needs_two_days_inside_the_range(self):
        self.trend['points'] = self.trend['points'][:1]
        with self.assertRaises(ValueError):
            body(self.trend)
        self.setUp()
        self.trend['points'][0]['date'] = '2026-12-25'
        with self.assertRaises(ValueError):
            body(self.trend)

    def test_trend_is_owner_only(self):
        out = subprocess.run([sys.executable, str(SCRIPTS / 'card_studio.py'), 'trend', 'x.png', '--photo', 'p.jpg'],
                             input=json.dumps(self.trend), text=True, capture_output=True)
        self.assertIn('photo not accepted', out.stderr)
