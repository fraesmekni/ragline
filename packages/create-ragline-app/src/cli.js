import { spawn } from "node:child_process";
import { resolve, relative } from "node:path";
import { createInterface, emitKeypressEvents } from "node:readline";
import { MODELS, STORES } from "./choices.js";
import { afterStartSteps, createApp, setupSteps, validateName } from "./generate.js";

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = paint(1);
const dim = paint(2);
const green = paint(32);
const cyan = paint(36);
const red = paint(31);

const HELP = `
${bold("create-ragline-app")}: a "chat with your documents" app with Next.js and Ragline.

Usage:
  npx create-ragline-app [name] [options]

Options:
  --model <name>   ${Object.keys(MODELS).join(" | ")}
  --store <name>   ${Object.keys(STORES).join(" | ")}
  --no-install     don't install dependencies
  --auth           add login: accounts, private documents, chats in the database
                   (PostgreSQL or MongoDB only)
  --no-auth        no login
  --yes, -y        use defaults for anything not given (openai, memory, no login)
  --help, -h       show this help
`;

/** Parses arguments: a project name and --flags. */
export function parseArgs(argv) {
  /** @type {{ name?: string, model?: string, store?: string, auth?: boolean, install: boolean, yes: boolean, help: boolean }} */
  const opts = { install: true, yes: false, help: false };
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--yes" || arg === "-y") opts.yes = true;
    else if (arg === "--no-install") opts.install = false;
    else if (arg === "--auth") opts.auth = true;
    else if (arg === "--no-auth") opts.auth = false;
    else if (arg === "--model" || arg === "--store") {
      const value = rest.shift();
      if (!value || value.startsWith("-")) throw new Error(`${arg} needs a value.`);
      opts[arg.slice(2)] = value;
    } else if (arg.startsWith("--model=") || arg.startsWith("--store=")) {
      const [key, value] = arg.slice(2).split("=");
      opts[key] = value;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option ${arg}. Run with --help to see the options.`);
    } else if (!opts.name) opts.name = arg;
    else throw new Error(`Unexpected argument "${arg}".`);
  }
  if (opts.model && !MODELS[opts.model]) {
    throw new Error(
      `Unknown model "${opts.model}". Choose: ${Object.keys(MODELS).join(", ")}.`,
    );
  }
  if (opts.store && !STORES[opts.store]) {
    throw new Error(
      `Unknown store "${opts.store}". Choose: ${Object.keys(STORES).join(", ")}.`,
    );
  }
  if (opts.auth && opts.store === "memory") {
    throw new Error("--auth needs a database: use --store postgres or --store mongodb.");
  }
  return opts;
}

/** The package manager that ran us (npx, pnpm dlx, yarn create, bunx). */
export function detectPackageManager(
  userAgent = process.env.npm_config_user_agent ?? "",
) {
  for (const pm of ["pnpm", "yarn", "bun"]) if (userAgent.startsWith(pm)) return pm;
  return "npm";
}

function ask(question, fallback) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((done) => {
    rl.question(`${green("?")} ${bold(question)} ${dim(`(${fallback})`)} `, (answer) => {
      rl.close();
      done(answer.trim() || fallback);
    });
  });
}

/** An arrow-key menu. Falls back to the first choice when there is no terminal. */
function select(question, choices) {
  if (!process.stdin.isTTY) return Promise.resolve(choices[0].value);
  return new Promise((done, fail) => {
    let index = 0;
    const out = process.stdout;
    const render = (first) => {
      if (!first) out.write(`\x1b[${choices.length}A`);
      for (const [i, c] of choices.entries()) {
        const line =
          i === index
            ? `${cyan("❯")} ${bold(c.label)} ${dim(c.hint)}`
            : `  ${c.label} ${dim(c.hint)}`;
        out.write(`\x1b[2K${line}\n`);
      }
    };
    out.write(
      `${green("?")} ${bold(question)} ${dim("(arrows, then Enter)")}\n\x1b[?25l`,
    );
    render(true);
    emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const finish = () => {
      process.stdin.off("keypress", onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      out.write("\x1b[?25h");
    };
    const onKey = (_str, key) => {
      if (key.ctrl && key.name === "c") {
        finish();
        fail(new Error("Cancelled."));
      } else if (key.name === "up" || key.name === "k") {
        index = (index - 1 + choices.length) % choices.length;
        render(false);
      } else if (key.name === "down" || key.name === "j") {
        index = (index + 1) % choices.length;
        render(false);
      } else if (key.name === "return") {
        finish();
        out.write(`\x1b[${choices.length + 1}A\x1b[0J`);
        out.write(`${green("✔")} ${bold(question)} ${cyan(choices[index].label)}\n`);
        done(choices[index].value);
      }
    };
    process.stdin.on("keypress", onKey);
  });
}

/** Runs "<package manager> install". The command is fixed text, never user input. */
function install(pm, cwd) {
  return new Promise((done) => {
    // On Windows, npm and pnpm are .cmd files that need a shell: pass one
    // command string (no argument list), which Node accepts without warnings.
    const child =
      process.platform === "win32"
        ? spawn(`${pm} install`, { cwd, stdio: "inherit", shell: true })
        : spawn(pm, ["install"], { cwd, stdio: "inherit" });
    child.on("close", (code) => done(code === 0));
    child.on("error", () => done(false));
  });
}

const menu = (table) =>
  Object.entries(table).map(([value, c]) => ({ value, label: c.label, hint: c.hint }));

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  process.stdout.write(
    `\n${bold("Ragline")} ${dim("· chat with your documents, in Next.js")}\n\n`,
  );

  let name =
    opts.name ?? (opts.yes ? "my-rag-app" : await ask("Project name?", "my-rag-app"));
  while (validateName(name)) {
    process.stdout.write(`${red("✖")} ${validateName(name)}\n`);
    if (opts.yes || !process.stdin.isTTY) return 1;
    name = await ask("Project name?", "my-rag-app");
  }
  const model =
    opts.model ?? (opts.yes ? "openai" : await select("Which AI model?", menu(MODELS)));
  const store =
    opts.store ??
    (opts.yes ? "memory" : await select("Where to store your documents?", menu(STORES)));

  const auth =
    store === "memory"
      ? false
      : (opts.auth ??
        (opts.yes
          ? false
          : await select("Add login?", [
              {
                value: false,
                label: "No",
                hint: "one shared knowledge base, chats in the browser",
              },
              {
                value: true,
                label: "Yes",
                hint: "accounts, private documents per user, chats saved in the database",
              },
            ])));
  if (opts.auth && store === "memory") {
    throw new Error("Login needs a database: choose PostgreSQL or MongoDB.");
  }

  const dir = resolve(name);
  await createApp({
    dir,
    name,
    model,
    store,
    auth,
    raglineSpec: process.env.CREATE_RAGLINE_APP_RAGLINE,
  });
  const summary = [
    MODELS[model].display,
    STORES[store].display,
    ...(auth ? ["login"] : []),
  ];
  process.stdout.write(
    `\n${green("✔")} Created ${bold(name)} ${dim(`(${summary.join(" · ")})`)}\n`,
  );

  const pm = detectPackageManager();
  let installed = false;
  if (opts.install) {
    process.stdout.write(`\nInstalling dependencies with ${pm}...\n\n`);
    installed = await install(pm, dir);
    if (!installed)
      process.stdout.write(
        `\n${red("✖")} Install failed. Run "${pm} install" in the folder.\n`,
      );
  }

  const runDev = pm === "npm" ? "npm run dev" : `${pm} dev`;
  const steps = [`cd ${relative(process.cwd(), dir) || "."}`];
  if (!installed) steps.push(`${pm} install`);
  steps.push(
    ...setupSteps(model, store, auth),
    `${runDev}   ${dim("→ http://localhost:3000")}`,
    ...afterStartSteps(auth),
  );
  process.stdout.write(
    `\n${bold("Next steps:")}\n${steps.map((s, i) => `  ${dim(`${i + 1}.`)} ${s}`).join("\n")}\n`,
  );
  if (store === "memory") {
    process.stdout.write(
      `\n${dim("In memory: uploads are lost on restart. Switch to PostgreSQL or MongoDB in lib/rag.ts later.")}\n`,
    );
  }
  process.stdout.write("\n");
  return 0;
}
