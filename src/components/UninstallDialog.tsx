import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface UninstallDialogProps {
  engineName: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Confirmation modal for deleting an engine; loaded on demand so its Radix code stays off startup. */
export function UninstallDialog({ engineName, onOpenChange, onConfirm }: UninstallDialogProps) {
  return (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg text-primary">
            Uninstall {engineName}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Stops the server and deletes all databases, the cluster and the downloaded {engineName}{" "}
            binaries. This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel variant="secondary">Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            Uninstall
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
