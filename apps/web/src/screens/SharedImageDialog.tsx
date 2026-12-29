import React from "react";
import { ChevronRight, ImageOff, PanelBottom, PanelTop } from "lucide-react";
import { DialogFrame } from "../ui/DialogFrame.tsx";

export type SharedImageUse = "front" | "back" | "occlusion";

const USES = [
  { use: "front", label: "Bild auf die Vorderseite", icon: PanelTop },
  { use: "back", label: "Bild auf die Rückseite", icon: PanelBottom },
  { use: "occlusion", label: "Teile verdecken und abfragen", icon: ImageOff },
] as const satisfies ReadonlyArray<{ use: SharedImageUse; label: string; icon: unknown }>;

/** What a picture shared from another app becomes; every choice ends in the editor. */
export function SharedImageDialog({ image, onUse, onClose }: { image: Blob; onUse: (use: SharedImageUse) => void; onClose: () => void }) {
  const [url, setUrl] = React.useState("");
  React.useEffect(() => {
    const created = URL.createObjectURL(image);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [image]);

  return (
    <DialogFrame open title="Karte aus Bild" size="s" testId="shared-image-dialog" onClose={onClose}>
      <div className="grid gap-4">
        {url ? <img src={url} alt="Geteiltes Bild" className="max-h-48 max-w-full justify-self-center rounded-control border border-core-border object-contain" /> : null}
        <div className="grid gap-2">
          {USES.map(({ use, label, icon: Icon }) => (
            <button key={use} type="button" className="flex min-h-control items-center gap-3 rounded-control border border-core-border bg-core-surface px-4 text-left core-body font-semibold text-core-text hover:bg-core-subtle" onClick={() => onUse(use)}>
              <Icon size={18} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">{label}</span>
              <ChevronRight size={18} className="shrink-0 text-core-muted" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </DialogFrame>
  );
}
