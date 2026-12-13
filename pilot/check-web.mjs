import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const consumer = path.resolve(process.argv[2]);
const vite = require.resolve("vite", { paths: [consumer] });
const rolldownPath = require.resolve("rolldown", { paths: [vite] });

const VIRTUAL_ENTRY = path.join(consumer, "__pilot_web_check_entry__.mjs");

function virtualEntryPlugin(contents) {
  return {
    name: "virtual-entry",
    resolveId(source) {
      if (source === VIRTUAL_ENTRY) return VIRTUAL_ENTRY;
      return null;
    },
    load(id) {
      if (id === VIRTUAL_ENTRY) return contents;
      return null;
    },
  };
}

const nativeFree = {
  name: "native-free",
  resolveId(source) {
    if (/NativeReceipt|\.native(\.|$)/.test(source)) {
      throw new Error(`Native import forbidden: ${source}`);
    }
    return null;
  },
};

async function bundleEntry(rolldown, contents, conditionNames) {
  const bundle = await rolldown({
    input: VIRTUAL_ENTRY,
    cwd: consumer,
    platform: "browser",
    resolve: {
      conditionNames: [...conditionNames, "browser", "import", "module", "default"],
      extensions: [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
    },
    plugins: [virtualEntryPlugin(contents), nativeFree],
    onwarn() {},
  });
  try {
    const { output } = await bundle.generate({ format: "cjs" });
    const chunk = output[0];
    return {
      code: chunk.code,
      inputs: Object.keys(chunk.modules).filter((id) => id !== VIRTUAL_ENTRY),
    };
  } finally {
    await bundle.close();
  }
}

async function main() {
  const { rolldown } = await import(pathToFileURL(rolldownPath).href);
  // Prove the graph reader rejects a native import before trusting its pass.
  await assert.rejects(
    bundleEntry(
      rolldown,
      'import "./node_modules/react-native-receipt-scanner/src/NativeReceiptOverlapPilot";',
      []
    ),
    /Native import forbidden/
  );
  for (const conditions of [[], ["source"]]) {
    const result = await bundleEntry(
      rolldown,
      'export {scan, getOcrCapabilities} from "react-native-receipt-scanner";',
      conditions
    );
    const module = { exports: {} };
    runInNewContext(result.code, { module, exports: module.exports });
    assert.deepEqual(JSON.parse(JSON.stringify(await module.exports.scan())), {
      status: "cancelled",
      images: [],
      rejectedImages: [],
      pageUris: [],
      discardedPageCount: 0,
    });
    assert.equal((await module.exports.getOcrCapabilities()).platform, "web");
    console.log(JSON.stringify({ conditions, inputs: result.inputs, nativeFree: true }));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
