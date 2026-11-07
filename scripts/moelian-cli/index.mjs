#!/usr/bin/env node
import { CliError } from './core.mjs';
import { run } from './commands.mjs';
try {
	const data = await run(process.argv.slice(2), {
		onProgress: (progress) =>
			process.stderr.write(`${JSON.stringify(progress)}\n`),
	});
	process.stdout.write(
		`${JSON.stringify({ success: data.success !== false, data }, null, 2)}\n`,
	);
	if (data.success === false) process.exitCode = 5;
} catch (error) {
	const known = error instanceof CliError;
	process.stdout.write(
		`${JSON.stringify({ success: false, error: known ? error.message : '本地处理失败，请检查输入文件、依赖安装及目录权限', exitCode: known ? error.exitCode : 1 })}\n`,
	);
	process.exitCode = known ? error.exitCode : 1;
}
