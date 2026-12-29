import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { InstanceInfo } from "@/lib/types";

interface NewDatabaseDialogProps {
  target: InstanceInfo;
  name: string;
  error: string | null;
  creating: boolean;
  onNameChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

/** Create-database modal; loaded on demand so its Radix code stays off the startup path. */
export function NewDatabaseDialog({
  target,
  name,
  error,
  creating,
  onNameChange,
  onOpenChange,
  onCancel,
  onSubmit,
}: NewDatabaseDialogProps) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-lg text-primary">New database</DialogTitle>
          <DialogDescription>
            Creates a database on {target.connection.host}:{target.connection.port} and opens it
            in a new tab.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <Input
            autoFocus
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder="my_database"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            disabled={creating}
            aria-label="Database name"
            aria-invalid={error ? true : undefined}
            className="h-10 rounded-xl border-0 bg-muted px-3 font-mono text-[13px] shadow-xs md:text-[13px]"
          />
          {error && (
            <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onCancel} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating || name.trim().length === 0}>
              {creating ? "Creating…" : "Create database"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
