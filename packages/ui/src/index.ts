// @globalens/ui: tokens (tokens.css), the type stack (fonts.css, fonts.json), the five primitives
// (Panel, Chip, Badge, ListRow, Readout), times, languages and the UI strings.
export { Badge, type BadgeProps } from "./primitives/Badge";
export { Chip, type ChipProps } from "./primitives/Chip";
export { EnglishLine, EnglishLinesNote, type Gloss } from "./primitives/EnglishLine";
export { ListRow, type ListRowProps, type OutletCopies } from "./primitives/ListRow";
export { Panel, type PanelProps } from "./primitives/Panel";
export { Readout, type ReadoutProps } from "./primitives/Readout";
export { Time, type TimeProps } from "./primitives/Time";
export { isKnownForeign } from "./device-translation";
export { directionOf, langByIndex, languageName, LANGS, type Direction, type Lang } from "./lang";
export { copiesLabel, information, interpolate, staleCopy, strings, type Stream } from "./strings";
export { formatClock, formatUtc, formatUtcClock } from "./time";

export { dataAgeLabel } from "./strings";

export { costCopy } from "./cost-strings";
export { statsCopy } from "./stats-strings";
export { readerStrings } from "./reader-strings";
export { publisherUrl } from "./publisher-url";

export {headlineLanguage, headlineLanguageLabel} from "./headline-language";
