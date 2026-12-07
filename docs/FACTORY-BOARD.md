# Factory kanban board

The Software Factory loop tracks its issues on a GitHub Project V2 kanban
board: [nan-vscode Software Factory](https://github.com/users/svg153/projects/9).

## Link

The board is registered in the factory state file
`.software-factory/state.json` (fields `project_id`, `project_pvt_id`,
`project_url`, `project_owner`). That directory is git-ignored, so the link is
per-worktree state, not repository content; this document is the durable
record of which board backs the factory for this repository.

## Status columns

The board's `Status` field uses the kanban columns the factory derives from
its state:

| Column | Factory state |
| --- | --- |
| Backlog | Issues planned but not claimable yet (dependencies open) |
| Todo | Claimable issues (all dependencies done) |
| In Progress | Issues with an open implementation task |
| In Review | Issues whose PR is open and awaiting feedback/merge |
| Done | Issues implemented and shipped |

## Sync

Run the factory's `sync_project` action (Software Factory canvas panel or the
runner web panel) to push each issue's derived column to the board's `Status`
field. The sync is best-effort: items that cannot be edited (missing from the
board, permission errors) are recorded in `state.json` notes instead of
breaking the loop.