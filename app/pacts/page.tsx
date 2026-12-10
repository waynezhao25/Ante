import { redirect } from "next/navigation";
import { account, db } from "../account/store";
import { readPactWorkspace } from "../database/pact-workspace";
import Workspace from "../workspace";

export default async function PactsPage() {
  const user = await account();
  if (!user) redirect("/?mode=signin");
  const workspace = readPactWorkspace(db(), user.id, new Date());
  return <Workspace {...workspace} />;
}
