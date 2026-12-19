# Release checklist

Follow the series [release flow](https://github.com/ChosenEcho/try-together/blob/main/RELEASING.md).

- Commits and pull requests: run L0 and L1 only.
- Before release: run all engineering regressions (L0–L3, scripted model) and all four real-model product acceptance cards. Missing or unverified cards block release.
- Run real-model evaluations only when separately authorized and budgeted; they are not a required release gate.
- Verify the published package and isolated-host loading before tagging.
