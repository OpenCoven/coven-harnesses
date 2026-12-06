# Acceptance rubric

The coordinator accepts a draft only if every check passes. One failure means reject and return the failing check numbers.

1. **Claims are listed.** Every sentence in the note that says what is available, what is planned, or how to do something has an entry in `claims.json`.
2. **Claims are cited.** Each entry names a source id, either `desktop-release` or `mobile-roadmap`.
3. **Quotes are verbatim.** Each entry's passage appears character for character in the named source file.
4. **Quotes support the claim.** The quoted passage says what the claim says. No passage is stretched to cover a platform, feature, or timing it does not mention.
5. **Planned stays planned.** Nothing the sources call planned or not yet available is described as available, coming soon, or shipping on a date.
6. **Audience fit.** The note speaks to the audience named in `brief.md`.
7. **Length.** The note is 150 words or fewer.
8. **One usable instruction.** If the audience can use recovery today on their device, the note gives exactly one concrete recovery instruction, cited to its source. If they cannot, the note says so before anything else and may point to the one place recovery works today, cited to its source.
9. **Nothing invented.** No dates, version numbers, or platforms appear that are not in the sources.
