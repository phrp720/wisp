import { writeWebPage } from "../../scripts/web.mjs";

export default async function setup(): Promise<void> {
  await writeWebPage();
}
