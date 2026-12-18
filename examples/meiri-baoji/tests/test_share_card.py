"""Share only deliberate fields. These tests need neither the toolbox renderer nor a network."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'skill/scripts'))
from share_card import facts, single, postcard, background


class ShareTest(unittest.TestCase):
    def setUp(self):
        self.days = [{'date': f'2026-12-{i:02d}'} for i in range(7, 14)]
        self.week = {'days': self.days, 'notes': '私人日记', 'nickname': '私人名字', 'photos': ['/private.jpg']}

    def test_local_photo_is_a_standalone_jpeg_without_metadata(self):
        import base64
        import io
        try:
            from PIL import Image
        except ImportError:
            self.skipTest('optional photo support needs Pillow')
        url = background('meal', ROOT / 'skill/assets/meal.webp')
        self.assertTrue(url.startswith('data:image/jpeg;base64,'))
        with Image.open(io.BytesIO(base64.b64decode(url.split(',')[1]))) as image:
            self.assertEqual(image.size, (1080, 1440))
            self.assertFalse(image.getexif())

    def test_counts_come_only_from_the_selected_activity(self):
        self.days[1].update(trained=True, minutes=32, meals=2, score=90, recovery={'hours': 5}, kcal=2300)
        self.days[2].update(trained=True, minutes=42, meals=0)
        self.days[3].update(trained=False, minutes=30, meals=1)
        self.assertEqual(facts(self.week), {'range': '12.07 – 12.13', 'count': 2, 'minutes': 74,
                                           'active': [False, True, True, False, False, False, False]})
        self.assertEqual(facts(self.week, 'meal'), {'range': '12.07 – 12.13', 'count': 2})
        for theme in ('run', 'meal'):
            markup = postcard(facts(self.week, theme), theme)
            self.assertNotIn('私人', markup)
            self.assertNotIn('/private.jpg', markup)
            self.assertIn('AI 配图', markup)
            self.assertEqual((ROOT / 'skill/assets' / (theme + '-title.svg')).read_bytes(),
                             (ROOT / 'app/public' / (theme + '-title.svg')).read_bytes())

    def test_empty_week_and_wrong_activity_do_not_produce_fake_results(self):
        for theme in ('run', 'meal'):
            with self.assertRaises(ValueError):
                facts(self.week, theme)
        self.days[0].update(trained=True)
        self.assertEqual(facts(self.week)['minutes'], 0)
        with self.assertRaises(ValueError):
            facts(self.week, 'meal')

    def test_invalid_dates_or_numbers(self):
        self.days[0].update(trained=True, minutes='私密')
        with self.assertRaises(ValueError):
            facts(self.week)
        self.days[0].update(minutes=20, date=self.days[1]['date'])
        with self.assertRaises(ValueError):
            facts(self.week)

    def test_single_uses_only_the_matching_record_and_fixed_labels(self):
        date = '2026-12-12'
        daily = {'date': date, 'checkins': [
            {'id': 21, 'date': date, 'kind': 'meal', 'label': '我的地址', 'data': {'kcal': 210}},
            {'id': 22, 'date': date, 'kind': 'workout', 'data': {'minutes': 32}},
            {'id': 23, 'date': date, 'kind': 'workout', 'data': {}},
        ]}
        self.assertEqual(single(daily, 'meal', 21), {'range': '2026.12.12', 'caption': '餐桌日记'})
        self.assertEqual(single(daily, 'run', 22)['minutes'], 32)
        daily['checkins'][0]['label'] = '晚餐 · 餐馆地址'
        daily['checkins'][1]['data']['sport'] = 'strength'
        self.assertEqual(single(daily, 'meal', 21)['scene'], 'dinner')
        self.assertEqual(single(daily, 'meal', 21)['caption'], '晚餐')
        self.assertEqual(single(daily, 'run', 22)['scene'], 'strength')
        for wrong in (21, 23, 24):
            with self.assertRaises(ValueError):
                single(daily, 'run', wrong)
