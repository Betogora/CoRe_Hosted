import { CreationActionCard } from "../ui/CreationActionCard.tsx";
import { creationMethods, type SelectableCreationMethod } from "../creationMethods.ts";

export interface CreationHomeProps {
  onSelect: (method: SelectableCreationMethod) => unknown;
}

export function CreationHome({ onSelect }: CreationHomeProps) {
  return (
    <section className="grid items-stretch gap-4 md:grid-cols-3" aria-label="Erstellungsart">
      {creationMethods.map((method) => (
        <CreationActionCard key={method.id} title={method.title} icon={method.icon} onSelect={() => onSelect(method.id)} />
      ))}
    </section>
  );
}
