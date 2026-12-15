import { spawn, execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { antigravityQuotas, codexQuotas, copilotQuotas } from "./quotas.mjs";

async function codex(executable) {
  const child = spawn(executable, ["app-server", "--listen", "stdio://"], {
    cwd: process.env.HOME, stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ""}` },
  });
  const result = await new Promise(resolve => {
    const finish = value => {
      clearTimeout(timer);
      child.kill();
      resolve(value);
    };
    const timer = setTimeout(() => finish({ status: "Unavailable" }), 7000);
    child.on("error", () => finish({ status: "CLI unavailable" }));
    child.on("exit", () => finish({ status: "Unavailable" }));
    child.stdin.on("error", () => finish({ status: "Unavailable" }));
    const send = request => child.stdin.write(JSON.stringify(request) + "\n");
    let plan;
    createInterface({ input: child.stdout }).on("line", line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.id === 1 && message.result) {
        send({ method: "initialized" });
        send({ id: 2, method: "account/read", params: { refreshToken: false } });
        return;
      }
      if (message.id === 2 && message.result) {
        const account = message.result.account;
        if (!account) return finish({ status: "Sign in to Codex" });
        if (account.type !== "chatgpt") return finish({ status: "ChatGPT subscription required" });
        plan = account.planType;
        send({ id: 3, method: "account/rateLimits/read", params: {} });
        return;
      }
      if (message.id === 3 && message.result) return finish({ plan, rows: codexQuotas(message.result) });
      if ([1, 2, 3].includes(message.id)) finish({ status: "Unavailable" });
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr-usage", version: "1.0.0" } } });
  });
  return result;
}

async function copilot() {
  // Let the SDK resolve the local login without a project shell's token override.
  for (const name of ["GITHUB_TOKEN", "GH_TOKEN", "COPILOT_GITHUB_TOKEN", "GITHUB_COPILOT_API_TOKEN", "COPILOT_API_URL"]) {
    delete process.env[name];
  }
  const { CopilotClient, RuntimeConnection } = await import("@microsoft/copilot-sdk");
  const client = new CopilotClient({ mode: "coding-agent", runtime: RuntimeConnection.forSpawnedStdio() });
  try {
    await client.start();
    const auth = await client.getAuthStatus();
    if (!auth.isAuthenticated) return { status: "Sign in to Copilot" };
    return { rows: copilotQuotas(await client.rpc.account.getQuota({})) };
  } finally {
    await client.stop();
  }
}

function antigravity(executable) {
  try {
    const output = execFileSync(executable, ["usage", "--json"], {
      cwd: process.env.HOME, timeout: 15000, stdio: ["ignore", "pipe", "ignore"],
    });
    const data = JSON.parse(output);
    if (data.status === "SUCCESS") return { rows: antigravityQuotas(data) };
    return { status: "Check agy usage" };
  } catch (error) {
    return { status: error.code === "ENOENT" ? "CLI unavailable" : "Check agy usage" };
  }
}

try {
  const [provider, executable] = process.argv.slice(2);
  const result = await { codex, copilot, antigravity }[provider](executable);
  process.stdout.write(JSON.stringify(result) + "\n");
} catch {
  // Report only a status to Herdr; tool diagnostics may include account data.
  process.stdout.write('{"status":"Unavailable"}\n');
}
