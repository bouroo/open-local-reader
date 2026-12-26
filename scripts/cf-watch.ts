import { readFileSync } from "node:fs";

const configPath = `${process.env.HOME}/Library/Preferences/.wrangler/config/default.toml`;
const token = readFileSync(configPath, "utf8").match(/oauth_token\s*=\s*"([^"]+)"/)?.[1];
const account = "83218505d1e4b98be11029a05c56a531";
const headers = { authorization: `Bearer ${token}` };

for (let i = 0; i < 24; i++) {
  const body = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/openlocalreader/deployments?page=1`, { headers })).json();
  const latest = body.result?.[0];
  const commit = latest?.deployment_trigger?.metadata?.commit_hash?.slice(0, 7);
  console.log(new Date().toISOString().slice(11, 19), commit, latest?.latest_stage?.name, latest?.latest_stage?.status);
  if (latest?.latest_stage?.status === "success" && commit === "4b50252") break;
  await new Promise((r) => setTimeout(r, 5000));
}
