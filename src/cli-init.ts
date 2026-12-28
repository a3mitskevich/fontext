import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { c } from "./cli-output";
import { VALID_FORMATS } from "./cli-args";
class Prompter {
  private lines: string[] = [];
  private lineResolvers: ((line: string) => void)[] = [];
  private rl: readline.Interface;

  constructor() {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: false,
    });
    this.rl.on("line", (line) => {
      const resolver = this.lineResolvers.shift();
      if (resolver) {
        resolver(line);
      } else {
        this.lines.push(line);
      }
    });
  }

  private nextLine(): Promise<string> {
    const buffered = this.lines.shift();
    if (buffered !== undefined) {
      return Promise.resolve(buffered);
    }
    return new Promise((resolve) => {
      this.lineResolvers.push(resolve);
    });
  }

  async ask(question: string, defaultValue?: string): Promise<string> {
    const suffix = defaultValue ? ` ${c.dim}(${defaultValue})${c.reset}` : "";
    process.stdout.write(`  ${c.cyan}?${c.reset} ${question}${suffix}: `);
    const answer = await this.nextLine();
    return answer.trim() || defaultValue || "";
  }

  close(): void {
    this.rl.close();
  }
}

export async function runInit(): Promise<void> {
  const configPath = path.resolve(".fontextrc.json");
  const prompter = new Prompter();

  try {
    if (fs.existsSync(configPath)) {
      const overwrite = await prompter.ask(".fontextrc.json already exists. Overwrite? (y/N)", "N");
      if (overwrite.toLowerCase() !== "y") {
        console.log(`  ${c.dim}Aborted.${c.reset}`);
        return;
      }
    }

    console.log();
    console.log(`  ${c.bold}fontext init${c.reset}`);
    console.log();

    const input = await prompter.ask("Path to font file", "font.woff2");
    const defaultName = path.basename(input, path.extname(input));
    const fontName = await prompter.ask("Output font name", defaultName);

    const engineChoice = await prompter.ask(
      `Engine — 1) icon ${c.dim}(default)${c.reset}  2) subset  3) convert`,
      "1",
    );
    const engineMap: Record<string, string> = { "1": "icon", "2": "subset", "3": "convert" };
    const engine = engineMap[engineChoice] ?? "icon";

    const formatsChoice = await prompter.ask(
      `Formats — 1) woff2,ttf ${c.dim}(default)${c.reset}  2) all  3) custom (SVG font output requires icon or convert)`,
      "1",
    );
    let formats: string[];
    if (formatsChoice === "2") {
      formats = [...VALID_FORMATS];
    } else if (formatsChoice === "3") {
      const custom = await prompter.ask(`Formats (${VALID_FORMATS.join(", ")})`, "woff2,ttf");
      formats = custom.split(",").map((f) => f.trim());
    } else {
      formats = ["woff2", "ttf"];
    }

    const config: Record<string, unknown> = { input, fontName, engine, formats };

    if (engine === "icon") {
      config.ligatures = ["home", "search"];
    } else if (engine === "subset") {
      config.characters = "ABCabc0123";
    }

    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

    console.log();
    console.log(`  ${c.green}✓${c.reset} Created ${c.cyan}.fontextrc.json${c.reset}`);
    console.log();
  } finally {
    prompter.close();
  }
}
