import { main } from "./cli-run";
import { printError } from "./cli-output";

main(process.argv.slice(2)).catch((error: Error) => {
  printError(error.message);
  process.exitCode = 1;
});
