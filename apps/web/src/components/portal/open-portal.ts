import "server-only";
import { notFound, redirect } from "next/navigation";
import { getOwner, type PortalOwner } from "@/server/portal";

/**
 * The Client whose page is opened at this address; "not found" when there is none. An older name of theirs, or their link hash, goes on
 * to the same page (`path`) at the name in use. Never a permanent redirect: browsers keep those, and a Client can go back to an older name.
 */
export async function openPortal(address: string, path: (now: string) => string): Promise<PortalOwner> {
  const owner = await getOwner(address);
  if (!owner) notFound();
  if (owner.userHash !== address) redirect(path(owner.userHash));
  return owner;
}
