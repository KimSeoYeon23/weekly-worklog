// Stryker buildCommand: links node_modules into a Stryker sandbox before the tests run
// (stryker.config.json sets symlinkNodeModules to false so Stryker does not do it).
// Stryker's own linking points packages/*/node_modules at the real workspace, so a workspace
// dependency such as @weekly-worklog/shared would load the unmutated original files. Here the
// root node_modules is linked as a whole, and each package gets a real node_modules directory
// whose entries link to the originals, except workspace packages, which link to their
// sandbox copies.
import { mkdir, readdir, readlink, symlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

// Stryker runs this in <workspace>/.stryker-tmp/sandbox-<id>.
const sandbox = process.cwd();
if (basename(dirname(sandbox)) !== '.stryker-tmp')
  throw new Error('Run this only inside a Stryker sandbox.');
const workspace = dirname(dirname(sandbox));

await symlink(join(workspace, 'node_modules'), join(sandbox, 'node_modules'), 'junction');
for (const name of await readdir(join(sandbox, 'packages'))) {
  const original = join(workspace, 'packages', name, 'node_modules');
  let entries: string[];
  try {
    entries = await readdir(original);
  } catch {
    continue;
  }
  const modules = join(sandbox, 'packages', name, 'node_modules');
  await mkdir(modules);
  for (const entry of entries) {
    if (entry !== '@weekly-worklog') {
      await symlink(join(original, entry), join(modules, entry));
      continue;
    }
    await mkdir(join(modules, entry));
    for (const pkg of await readdir(join(original, entry))) {
      // Workspace links look like ../../../shared; their last segment names the package folder.
      const folder = basename(await readlink(join(original, entry, pkg)));
      await symlink(join(sandbox, 'packages', folder), join(modules, entry, pkg));
    }
  }
}
