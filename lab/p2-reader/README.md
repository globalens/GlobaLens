# Compare the reader layouts

The three working design candidates share the frozen data and the map controls. To repeat the original comparison, check out the prototype checkpoint for `feat(reader): prototype three layouts on the frozen news day` in a separate worktree, then run `mise run web:build` there.

Pass a local directory with `now.json`, `live/`, `basemap/` and `geo/` to `mise exec -- node lab/p2-reader/preview.mjs DATA_DIRECTORY`. The preview serves Atlas, Observatory and Front Page on consecutive loopback ports starting at 4641. Append `/?ll=50.45,30.52` to each address to compare the same view. The server reads the local data in place. Save screenshots containing real headlines in the private review folder.
