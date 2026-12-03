const fs = require('node:fs');
const path = require('node:path');

const filePath = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-router',
  'build',
  'fork',
  'NavigationContainer.js'
);

if (!fs.existsSync(filePath)) {
  // During installs that do not include Expo Router, there is nothing to patch.
  process.exit(0);
}

let source = fs.readFileSync(filePath, 'utf8');
const original = `    const [lastUnhandledLink, setLastUnhandledLink] = react_1.default.useState();
    const { getInitialState } = (0, useLinking_1.useLinking)(refContainer, {
        enabled: isLinkingEnabled,
        prefixes: [],
        ...linking,
    }, setLastUnhandledLink);`;
const patched = `    const [lastUnhandledLink, setLastUnhandledLink] = react_1.default.useState();
    const hasCommittedRef = react_1.default.useRef(false);
    const pendingUnhandledLinkRef = react_1.default.useRef();
    const handleUnhandledLink = react_1.default.useCallback((link) => {
        if (hasCommittedRef.current) {
            setLastUnhandledLink(link);
        }
        else {
            pendingUnhandledLinkRef.current = link;
        }
    }, []);
    react_1.default.useEffect(() => {
        hasCommittedRef.current = true;
        if (pendingUnhandledLinkRef.current !== undefined) {
            setLastUnhandledLink(pendingUnhandledLinkRef.current);
            pendingUnhandledLinkRef.current = undefined;
        }
    }, []);
    const { getInitialState } = (0, useLinking_1.useLinking)(refContainer, {
        enabled: isLinkingEnabled,
        prefixes: [],
        ...linking,
    }, handleUnhandledLink);`;

if (source.includes(patched)) {
  process.exit(0);
}

if (!source.includes(original)) {
  throw new Error(
    'Could not apply the Expo Router initial-linking patch. Check the installed expo-router version before continuing.'
  );
}

source = source.replace(original, patched);
fs.writeFileSync(filePath, source);
console.log('Applied Expo Router initial-linking mount-race patch.');
