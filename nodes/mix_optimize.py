"""Queue-time Text Mix optimization. Workflows carry Skill IDs, never endpoints or keys."""
import hashlib
import json
import re
from collections import OrderedDict
from pathlib import Path
from threading import RLock
from urllib.parse import urlsplit

from . import text_mix_lib as lib

BUILTIN_DIR = Path(__file__).resolve().parents[1] / 'skillprompt' / 'skills'
SKILL_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z')
LIMIT = 128
MAX_RULE_BYTES = 256 * 1024
CACHE = OrderedDict()
LOCK = RLock()


def _skills():
    result = {}
    for root in (BUILTIN_DIR, Path(lib.workshop_dir()) / 'skills'):
        try:
            entries = sorted(root.iterdir())
        except OSError:
            continue
        for folder in entries:
            if not SKILL_ID.fullmatch(folder.name) or folder.name == 'demo':
                continue
            source = folder / 'SKILL.md'
            if folder.is_symlink() or source.is_symlink() or not source.is_file():
                continue
            meta_path = folder / 'meta.json'
            meta = {} if meta_path.is_symlink() else lib._read_json(meta_path, {})
            name = meta.get('display_name') if isinstance(meta, dict) else None
            result[folder.name] = (source, name[:100] if isinstance(name, str) and name.strip() else folder.name)
    return result


def catalog():
    return [{'id': sid, 'name': name} for sid, (_, name) in sorted(_skills().items())]


def read_skill(sid):
    item = _skills().get(sid)
    if item is None:
        raise ValueError('找不到 Skill，请重新选择或安装该规则书')
    with item[0].open('rb') as rule:
        data = rule.read(MAX_RULE_BYTES + 1)
    if len(data) > MAX_RULE_BYTES:
        raise ValueError('Skill 文件过大')
    text = data.decode('utf-8-sig').strip()
    if not text:
        raise ValueError('Skill 文件为空')
    return text


def active_profile():
    settings = lib._read_json(Path(lib.workshop_dir()) / 'settings.json', {})
    llm = settings.get('llm', {}) if isinstance(settings, dict) else {}
    active = llm.get('active') if isinstance(llm, dict) else None
    profiles = llm.get('profiles', []) if isinstance(llm, dict) else []
    profile = next((p for p in profiles if isinstance(p, dict) and p.get('id') == active), {}) if isinstance(profiles, list) else {}
    base = str(profile.get('base_url') or '').strip().rstrip('/')
    model = str(profile.get('model') or '').strip()
    parts = urlsplit("")
    try:
        parts = urlsplit(base)
        valid = parts.scheme in ('http', 'https') and parts.hostname and not (parts.username or parts.password or parts.query or parts.fragment)
    except ValueError:
        valid = False
    if not valid or not model:
        raise ValueError('请先在「打开面板 → 配置LLM」选好有效的 API 服务地址和模型')
    if base.endswith('/chat/completions'):
        base = base.removesuffix('/chat/completions')
    elif not parts.path:
        base += '/v1'
    try:
        max_tokens = max(1, min(65536, int(profile.get('max_tokens') or 8192)))
    except (ValueError, TypeError):
        max_tokens = 8192
    level = profile.get('reasoning', 'off')
    return (base, model, str(profile.get('api_key') or ''), level if level in lib.REASONING_LEVELS else 'off', max_tokens)


def _digest(items):
    return hashlib.sha256(json.dumps(items, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def resolve(plan, count, widgets):
    if not plan:
        return [], None
    try:
        data = json.loads(plan) if isinstance(plan, str) and len(plan) <= 4096 else None
    except ValueError:
        data = None
    if not isinstance(data, dict):
        raise RuntimeError('文本混合：自动优化设置格式无效')
    jobs = []
    for i in range(1, count + 1):
        raw = str(widgets.get(f'box_{i}') or '').strip()
        if str(i) not in data or not widgets.get(f'enable_{i}') or not raw:
            continue
        sid = data[str(i)]
        if not isinstance(sid, str) or not SKILL_ID.fullmatch(sid):
            raise RuntimeError(f'文本混合第 {i} 格自动优化：请选择 Skill')
        try:
            rules = read_skill(sid)
        except (ValueError, OSError) as exc:
            problem = str(exc) if isinstance(exc, ValueError) and not isinstance(exc, UnicodeError) else '无法读取规则书（需要 UTF-8 文本）'
            raise RuntimeError(f'文本混合第 {i} 格 · {sid}：{problem}') from None
        jobs.append((i, sid, raw, rules))
    if not jobs:
        return jobs, None
    try:
        return jobs, active_profile()
    except ValueError as exc:
        i, sid, _, _ = jobs[0]
        raise RuntimeError(f'文本混合第 {i} 格 · {sid}：{exc}') from None


def recipient(plan):
    if not isinstance(plan, str) or not plan or len(plan) > 4096:
        return []
    try:
        token = json.loads(plan).get('_ui')
    except (ValueError, AttributeError):
        return []
    return [token] if isinstance(token, str) and re.fullmatch(r'[0-9a-f]{32}', token) else []


def fingerprint(plan, count, widgets):
    jobs, profile = resolve(plan, count, widgets)
    return _digest((jobs, profile)) if jobs else ''


def optimize(sid, raw, rules, profile):
    cache_key = _digest((sid, raw, rules, profile))
    with LOCK:
        if cache_key in CACHE:
            CACHE.move_to_end(cache_key)
            return CACHE[cache_key], True
        base, model, key, level, limit = profile
        messages = [{'role': 'system', 'content': rules}, {'role': 'user', 'content': raw}]
        try:
            response, _, _ = lib._chat_with_fallback(base, model, key, messages, level, limit, timeout=120,
                                                     allow_redirects=False)
        except RuntimeError as exc:
            status = re.match(r'HTTP (\d+)', str(exc))
            msg = f'模型接口返回 HTTP {status[1]}' if status else '模型接口未能返回有效响应，请检查连接或超时'
            raise RuntimeError(msg) from None
        try:
            choice = response['choices'][0]
            reason = choice.get('finish_reason')
            content = choice['message'].get('content')
        except (IndexError, TypeError, KeyError, AttributeError):
            raise RuntimeError('模型返回缺少提示词正文') from None
        if reason == 'length':
            raise RuntimeError('模型输出被截断，请提高最大输出长度或降低思考强度')
        if reason not in (None, 'stop', 'eos', 'end_turn'):
            raise RuntimeError('模型未正常完成提示词输出')
        result = lib.strip_think(content) if isinstance(content, str) else ''
        if re.fullmatch(r'```[^\n]*\n[\s\S]*\n```', result):
            result = result.split('\n', 1)[1].rsplit('\n', 1)[0].strip()
        if not result:
            raise RuntimeError('模型未返回可用正文，请检查规则书、输出长度及思考设置')
        CACHE[cache_key] = result
        if len(CACHE) > LIMIT:
            CACHE.popitem(last=False)
        return result, False
