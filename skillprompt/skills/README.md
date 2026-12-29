# Prompt rulebooks

Skill Writer and Skill Layout have been retired. This directory is retained for
existing user rulebooks; upgrading does not migrate or delete them. The Text Mix
optimization UI preview does not currently read these rulebooks or call an LLM.

Each rulebook lives at `skills/<name>/SKILL.md`. An optional `meta.json` provides
metadata such as `display_name`, `language`, and `notes`. The empty `demo/` shows the
folder layout. [TAG → English caption](tag-to-caption/SKILL.md) is an original example
for full scenes and prompt fragments. Keep private or third-party rulebooks out of
public commits and distribution archives.
