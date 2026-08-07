//@ts-check

"use strict";

const fs = require("fs");
const path = require("path");
const CopyPlugin = require("copy-webpack-plugin");

//@ts-check
/** @typedef {import('webpack').Configuration} WebpackConfig **/

/**
 * Resolves the full runtime dependency closure of yaml-language-server and
 * returns one CopyPlugin pattern per dependency package.
 *
 * We can't just copy `node_modules/yaml-language-server/node_modules`
 * (the previous approach): npm only nests a dependency there when it
 * conflicts with something else in the tree, and hoists everything else to
 * the project's top-level node_modules instead. Which packages end up
 * nested vs. hoisted depends on the rest of this project's dependency tree
 * and can change on any `npm install`, so that copy silently ships an
 * incomplete bundle whenever a dependency happens to be hoisted (as most of
 * them currently are) - the packaged extension's yamlls fails at startup
 * with `Cannot find module 'vscode-languageserver/node'`.
 *
 * Instead, walk yaml-language-server's declared dependencies with Node's own
 * resolution algorithm (`require.resolve`, searching from each package's own
 * directory), so we find each dependency wherever npm actually put it.
 */
function resolveYamlLanguageServerDependencyPatterns() {
  /** @type {Map<string, string>} package name -> resolved package directory */
  const resolved = new Map();

  // Some packages (e.g. vscode-uri, vscode-languageserver-types) restrict
  // their "exports" map and don't expose "./package.json", so resolving
  // "<pkg>/package.json" directly fails for them. Resolving the package's
  // main entry point works for every package (that's how `require(pkgName)`
  // itself works), and the package directory is just the node_modules/<pkg>
  // segment of that resolved path - read package.json from disk directly
  // rather than through module resolution.
  function resolvePackageDir(pkgName, searchFromDir) {
    const entryPath = require.resolve(pkgName, { paths: [searchFromDir] });
    const marker = path.join("node_modules", ...pkgName.split("/"));
    const markerIndex = entryPath.lastIndexOf(marker);
    if (markerIndex === -1) {
      throw new Error(`could not locate "${marker}" in resolved path ${entryPath}`);
    }
    return entryPath.slice(0, markerIndex + marker.length);
  }

  function collect(pkgName, searchFromDir) {
    if (resolved.has(pkgName)) {
      return;
    }

    let pkgDir;
    try {
      pkgDir = resolvePackageDir(pkgName, searchFromDir);
    } catch (err) {
      console.warn(
        `[webpack] could not resolve yaml-language-server dependency "${pkgName}", it will be missing from the bundle:`,
        err.message
      );
      return;
    }

    resolved.set(pkgName, pkgDir);

    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    for (const dep of Object.keys(pkgJson.dependencies || {})) {
      collect(dep, pkgDir);
    }
  }

  const yamllsDir = resolvePackageDir("yaml-language-server", __dirname);
  const yamllsPkgJson = JSON.parse(fs.readFileSync(path.join(yamllsDir, "package.json"), "utf8"));
  for (const dep of Object.keys(yamllsPkgJson.dependencies || {})) {
    collect(dep, yamllsDir);
  }

  return Array.from(resolved.entries()).map(([pkgName, pkgDir]) => ({
    from: pkgDir,
    to: path.resolve(__dirname, "dist", "node_modules", pkgName),
  }));
}

/** @type WebpackConfig */
const extensionConfig = {
  target: "node", // VS Code extensions run in a Node.js-context 📖 -> https://webpack.js.org/configuration/node/
  mode: "none", // this leaves the source code as close as possible to the original (when packaging we set this to 'production')

  entry: "./src/extension.ts", // the entry point of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
  output: {
    // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
    path: path.resolve(__dirname, "dist"),
    filename: "extension.js",
    libraryTarget: "commonjs2",
  },
  externals: {
    vscode: "commonjs vscode", // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
    // modules added here also need to be added in the .vscodeignore file
  },
  resolve: {
    // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
    extensions: [".ts", ".js"],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: "ts-loader",
          },
        ],
      },
    ],
  },
  devtool: "nosources-source-map",
  infrastructureLogging: {
    level: "log", // enables logging required for problem matchers
  },
  plugins: [
    new CopyPlugin({
      patterns: [
        {
          from: "./node_modules/yaml-language-server/LICENSE",
          to: path.resolve(__dirname, "dist", "out"),
        },
        {
          from: "./node_modules/yaml-language-server/out",
          to: path.resolve(__dirname, "dist", "out"),
        },
        ...resolveYamlLanguageServerDependencyPatterns(),
        {
          from: "./node_modules/yaml-language-server/bin",
          to: path.resolve(__dirname, "dist", "bin"),
        },
        {
          from: "./node_modules/yaml-language-server/l10n",
          to: path.resolve(__dirname, "dist", "l10n"),
        },
      ],
    }),
  ],
};

module.exports = [extensionConfig];
