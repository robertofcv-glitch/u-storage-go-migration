import { MoverWorkBoard } from "@/components/mover/MoverWorkBoard";

export function JobsSection({ id, scope }: { id: string; scope: string }) {
  return <MoverWorkBoard mode="admin" companyId={id} scope={scope} />;
}
