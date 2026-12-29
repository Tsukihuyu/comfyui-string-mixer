"""Regression tests; no real network, no private configuration."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('mixer_under_test', ROOT / '__init__.py')
assert spec is not None and spec.loader is not None
pkg = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = pkg
spec.loader.exec_module(pkg)
lib = sys.modules[f'{spec.name}.nodes.text_mix_lib']

PLAN = json.dumps({'1': 'tag-to-caption', '2': 'missing', '3': 'missing'})
ARGS = dict(separator=' | ', input_string='from upstream', box_1='rain, wet pavement',
            enable_1=True, box_2='must not leave box', enable_2=False, box_3='  ', enable_3=True)


class OptimizeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        cfg = dict(id='test', base_url='http://127.0.0.1:4567/v1', model='fixture', reasoning='off', max_tokens=512)
        self.settings = {'llm': {'active': 'test', 'profiles': [cfg]}}
        self.fixture = Path(self.tmp.name) / 'settings.json'
        self.fixture.write_text(json.dumps(self.settings), encoding='utf-8')
        p = patch.object(lib, 'workshop_dir', return_value=self.tmp.name)
        self.addCleanup(p.stop)
        p.start()

    def test_order_skip_cache_and_no_mutation(self):
        with patch.object(lib, '_chat_with_fallback', return_value=({'choices': [{'finish_reason':'stop', 'message':{'content':'Rain falls on wet pavement.'}}]}, 'off', '')) as chat:
            out = pkg.StringMixer().merge(optimization=PLAN, **ARGS)
            self.assertEqual(out['result'][0], 'from upstream | Rain falls on wet pavement.')
            self.assertEqual(ARGS['box_1'], 'rain, wet pavement')
            self.assertEqual(chat.call_count, 1)
            self.assertEqual(chat.call_args.args[3][1]['content'], ARGS['box_1'])
            self.assertEqual(pkg.StringMixer().merge(optimization=PLAN, **ARGS)['result'], out['result'])
            self.assertEqual(chat.call_count, 1)
            changed = {**ARGS, 'box_1': 'blue scarf'}
            pkg.StringMixer().merge(optimization=PLAN, **changed)
            self.assertEqual(chat.call_count, 2)
            self.settings['llm']['profiles'][0]['model'] = 'other-test-model'
            self.fixture.write_text(json.dumps(self.settings), encoding='utf-8')
            pkg.StringMixer().merge(optimization=PLAN, **changed)
            self.assertEqual(chat.call_count, 3)

    def test_missing_skill_fails_before_request(self):
        with patch.object(lib, '_chat_with_fallback') as chat:
            with self.assertRaisesRegex(RuntimeError, '第 1 格.*missing'):
                pkg.StringMixer().merge(optimization='{\"1\":\"missing\"}', **ARGS)
            chat.assert_not_called()

    def test_bad_result_not_cached_and_old_queue_remains_plain(self):
        self.assertEqual(pkg.StringMixer().merge(**ARGS), ('from upstream | rain, wet pavement',))
        with patch.object(lib, '_chat_with_fallback', return_value=({'choices': [{'finish_reason':'length','message':{'content':'truncated'}}]}, 'off', '')) as chat:
            for _ in range(2):
                with self.assertRaisesRegex(RuntimeError, '第 1 格.*截断'):
                    pkg.StringMixer().merge(optimization=PLAN, **{**ARGS,'box_1':'test truncation'})
            self.assertEqual(chat.call_count, 2)

    def test_unconfigured_profile_fails_before_request(self):
        self.fixture.write_text('{}', encoding='utf-8')
        with patch.object(lib, '_chat_with_fallback') as chat:
            with self.assertRaisesRegex(RuntimeError, '第 1 格.*配置LLM'):
                pkg.StringMixer().merge(optimization=PLAN, **ARGS)
            chat.assert_not_called()

    def test_larger_variants_use_same_logic_and_classic_stays_plain(self):
        fake = ({'choices': [{'message': {'content': 'A blue scarf.'}, 'finish_reason': 'stop'}]}, 'off', '')
        with patch.object(lib, '_chat_with_fallback', return_value=fake) as chat:
            for n in (5, 7):
                cls = pkg.NODE_CLASS_MAPPINGS[f'StringMixer{n}']
                opts = {str(n): 'tag-to-caption'}
                output = cls().merge(separator=', ', optimization=json.dumps(opts),
                                     **{f'box_{n}': f'blue scarf, box {n}', f'enable_{n}': True})
                self.assertEqual(output['result'][0], 'A blue scarf.')
                self.assertEqual(output['ui']['tmix_optimization'][0]['index'], n)
            self.assertEqual(chat.call_count, 2)
            self.assertNotIn('optimization', pkg.StringMixerClassic.INPUT_TYPES().get('optional', {}))

    def test_redirect_is_not_followed_for_queued_request(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.send_response(302)
                self.send_header("Location", "http://127.0.0.1:1/leak")
                self.end_headers()
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"choices":[{"message":{"content":"redirect should not be followed"},"finish_reason":"stop"}]}')
            def log_message(self, format, *args): pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.settings['llm']['profiles'][0]['base_url'] = f"http://127.0.0.1:{server.server_port}/v1"
        self.fixture.write_text(json.dumps(self.settings), encoding='utf-8')
        with self.assertRaisesRegex(RuntimeError, "第 1 格.*HTTP 302"):
            pkg.StringMixer().merge(optimization=PLAN, **ARGS)

    def test_cache_fingerprint_changes_with_rule_and_profile(self):
        with patch('mixer_under_test.nodes.mix_optimize.read_skill', return_value='rules A'):
            a = pkg.StringMixer.IS_CHANGED(optimization=PLAN, **ARGS)
        with patch('mixer_under_test.nodes.mix_optimize.read_skill', return_value='rules B'):
            b = pkg.StringMixer.IS_CHANGED(optimization=PLAN, **ARGS)
        self.assertNotEqual(a, b)
        self.assertEqual(pkg.StringMixer.IS_CHANGED(optimization=PLAN, **{**ARGS, 'enable_1': False}), '')


if __name__ == '__main__':
    unittest.main()