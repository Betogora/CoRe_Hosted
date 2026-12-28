interface ExampleQuestion { before: string; mark: string; after: string }

/** Every question asks for the same single fact: the planet with the shortest orbital period. */
export const QUESTIONS: readonly ExampleQuestion[] = [
  { before: "Welcher Planet hat die ", mark: "kürzeste Umlaufzeit", after: " um die Sonne?" },
  { before: "Auf welchem Planeten hättest du ", mark: "am häufigsten Geburtstag", after: "?" },
  { before: "Auf welchem Planeten ist ", mark: "ein Jahr am schnellsten vorbei", after: "?" },
  { before: "Welcher Planet umrundet die Sonne ", mark: "in den wenigsten Tagen", after: "?" },
];
export const ANSWER = "Merkur";

export const kindName = (index: number) => index ? `Variante\u00a0${index}` : "Original";

export function QuestionKind({ index, explained = false }: { index: number; explained?: boolean }) {
  return <span className="core-help-kind" data-variant={index ? "" : undefined}>{kindName(index)}{index && explained ? ": in neuen Worten" : null}</span>;
}

/** `plain` hides what is different, as the study session does before the answer. */
export function QuestionText({ index, plain = false }: { index: number; plain?: boolean }) {
  const { before, mark, after } = QUESTIONS[index];
  return <p className="core-help-question">{before}{plain ? mark : <mark className="core-help-mark" data-variant={index ? "" : undefined}>{mark}</mark>}{after}</p>;
}
