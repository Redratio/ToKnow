import { root,workspace } from '../src/learning.mjs'

process.env.TOKNOW_DATA_DIR=root
process.env.TOKNOW_WORKSPACE=workspace
process.env.TOKNOW_MODE='assistant'
await import('../src/server.mjs')
