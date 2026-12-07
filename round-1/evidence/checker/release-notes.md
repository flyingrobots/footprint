
### Fixed

- Stop opening the human report with **Conflicts** for target drift. Merged head against head, a peer that branched from an older target conflicted on paths the target changed in between, which the change never touched. A peer conflict now counts unless every conflicted path is one this change does not modify and on which the peer also conflicts with the change's base alone (flyingrobots/footprint#291). The explanation names the peer pull request, and the intersecting-work callout names a peer's drift-only conflict paths.

