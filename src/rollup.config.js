// required to resolve absolute paths to current dir
const resolveId = (importee, importer) => importee[0] === '/' ? __dirname + importee : null

export default {
  input: 'core/content.mjs',
  output: {
    file: 'core/bundle/content.bundle.js',
    format: 'cjs'
  },
  plugins: [
    { resolveId },
  ]
};
