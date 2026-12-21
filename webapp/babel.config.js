// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Targets match Mattermost 12 (webapp/channels/babel.config.js on release-12.0). No polyfills:
// the bundle shares the host's window, where global ones would patch Mattermost's built-ins.
const config = {
    presets: [
        ['@babel/preset-env', {
            targets: {
                chrome: 110,
                firefox: 102,
                edge: 110,
                safari: '16.4',
            },
            modules: false,
            debug: false,
            shippedProposals: true,
        }],

        // Babel 8 treats an unset BABEL_ENV/NODE_ENV, as in the webpack build, as development.
        ['@babel/preset-react', {runtime: 'automatic', development: false}],

        // onlyRemoveTypeImports:false keeps Babel 7's behaviour of eliding
        // imports used only as types even without an explicit `import type`.
        ['@babel/typescript', {onlyRemoveTypeImports: false}],
    ],
};

// Jest needs module transformation
config.env = {
    test: {
        presets: config.presets,
    },
};
config.env.test.presets[0][1].modules = 'auto';

module.exports = config;
