import { redirect } from "next/navigation";
import { account } from "../account/store";
import { db } from "../database/postgres";
import { readPactWorkspace } from "../database/pact-workspace";
import { readOwnProfile } from "../database/profiles";
import { proofAnalysisEnabled } from "./proof-analysis";
import Workspace from "../workspace";

export default async function PactsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const user = await account();
  if (!user) redirect("/?mode=signin");
  const sql = db();
  const [workspace, profile] = await Promise.all([
    readPactWorkspace(sql, user.id, new Date()),
    readOwnProfile(sql, user.id),
  ]);
  const { view } = await searchParams;
  const initialView = view === "history" || view === "reviews" ? view : "overview";
  return <Workspace {...workspace} profile={profile} initialView={initialView} proofChecksEnabled={proofAnalysisEnabled()} />;
}
