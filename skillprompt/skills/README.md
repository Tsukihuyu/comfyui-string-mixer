# Prompt rulebooks

Skill Writer and Skill Layout have been retired. Text Mix 3/5/7 can run a rulebook
when the workflow executes. It reads bundled rulebooks here and custom rulebooks
from `prompt-workshop/skills/` under the ComfyUI user directory. A custom rulebook
with the same folder ID takes precedence. Existing user rulebooks are not deleted.

Each rulebook lives at `skills/<name>/SKILL.md`. An optional `meta.json` provides
metadata such as `display_name`, `language`, and `notes`. The empty `demo/` shows the
folder layout. [TAG → English caption](tag-to-caption/SKILL.md) is an original example
for full scenes and prompt fragments. Keep private or third-party rulebooks out of
public commits and distribution archives.
