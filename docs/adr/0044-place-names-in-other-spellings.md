# ADR-0044 · Find a place by the spelling the reader knows

Status: proposed · 21 December 2026 · Phase 2 reader

## Context

The search box knew one English name for each place. "kiev" and "東京" found nothing. It also accepted the middle of a name, and Enter took the first place in the list, so "war" went to Warsaw, "oil" to Iloilo City and "ai" to Taiwan. A reader who wanted headlines about a subject was moved to a city instead.

The deferred download was 795.7 of 800 kB before this work, and place names already ship in several chunks. More names cannot go into the bundle.

## Prior

We expected to need a second dataset for native spellings, and that all spellings together would be too large to load at once.

## Options considered

- **Natural Earth's own `NAME_XX` columns.** They are in the file we already pin and credit, in the public domain. The first half of the prior was wrong: they cover 25 languages.
- **GeoNames alternate names.** Many more places and historical names, under CC BY. It is a new dataset, a new credit line and a much larger table, for places the offline index does not have.
- **Wikidata labels.** CC0 and broad, but we would have to match and review each place.
- **A geocoding service.** Sends what a reader types to a third party.
- **Country names from a table.** The browser already has them in every language through `Intl.DisplayNames`.

## Decision

- Only a whole name moves the globe on Enter. Anything else searches headlines and topics. The list still offers places that begin with what was typed, and the row that Enter will use is marked.
- Some small places have a name that is an everyday English word or a first name, such as Orange, Mary and Male. They are listed, but Enter searches the headlines. The names are a short list in our code.
- `gen-places.py` writes the other spellings to `public/place-names/`, one file for each script. The page reads one file when someone first types in that script. Nobody else downloads it.
- A table in `gen-places.py` adds the everyday short names that Natural Earth leaves out, such as 도쿄 and תל אביב, for ten cities. Spellings that differ only in the Hindi nasal letter, or in the Persian or Urdu form of an Arabic letter, count as the same.
- When nothing matches, the list may offer one place whose name is a single slip away ("Lodnon"). A wrong place is worse than none, so only English names count, the first letter has to agree, the word needs five letters, and a changed letter needs seven. A short list in our code names real places that are one letter from a listed one, such as Hainan. Enter still searches the headlines.
- A city carries GDELT's country, with one stated exception: Palestinian cities say Palestine, as the United Nations lists them. (GDELT writes Israel for Gaza City and Hebron, and Gaza Strip or West Bank for the others.) The rule makes a heading and its headlines agree: Sevastopol is in Ukraine, Laayoune in Western Sahara and Hargeisa in Somalia, and a contested city that GDELT does not name, such as Berbera, stands alone.
- `more-places.json` adds 362 large cities and places in the news that the 1:50m list lacks, such as Cologne, Haifa and Luhansk. Each row names the Wikidata item (CC0) that its coordinate and spellings were read from on 22 December 2026. This is a snapshot in the repository; nothing asks Wikidata when the site is built or used.
- Country names in other languages come from the browser. A short list in our code adds everyday names such as "UK" and "Holland".
- Enter waits for the names and says so. It has no time limit, because on a slow phone a limit searched headlines for a place that was about to be found. If the names cannot load, Enter goes on with the English names.

## Evidence

The files are 8 to 27 kB each when compressed, about 132 kB for all nine (research). They are static files and not JavaScript, so the bundle budget does not count them. That is a reason to keep them small and on demand, not a way around the limit.

## Consequences

A reader can type "Kiev", "Deutschland" or "東京". Smaller towns are still not found by name. Natural Earth's 1:10m list is the next option, also in the public domain; it would replace most of `more-places.json`.
