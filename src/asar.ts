import { closeSync, fstatSync, mkdirSync, openSync, readSync, realpathSync, statSync, writeFileSync, copyFileSync, constants } from 'node:fs'
import { join } from 'node:path'
import { record } from './config.ts'

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid or unsupported T3 Code frontend archive.')
}

/** Read the two Chromium pickles, then only the files under the bundled web root. */
export function extractClient(archive: string, destination: string) {
  const path = realpathSync(archive)
  const fd = openSync(path, 'r')
  try {
    const length = fstatSync(fd).size
    function read(start: number, size: number) {
      check(Number.isSafeInteger(start) && start >= 0 && start + size <= length)
      const bytes = Buffer.alloc(size)
      for (let done = 0; done < size;) {
        const count = readSync(fd, bytes, done, size - done, start + done)
        check(count > 0)
        done += count
      }
      return bytes
    }
    const header = read(0, 16)
    const size = header.readUInt32LE(4)
    const json = header.readUInt32LE(12)
    check(header.readUInt32LE(0) === 4 && header.readUInt32LE(8) === size - 4
      && size <= 16 * 1024 * 1024 && size === 8 + Math.ceil(json / 4) * 4 && size + 8 <= length)
    const folders = ['apps', 'server', 'dist', 'client']
    let root: unknown = JSON.parse(read(16, json).toString('utf8'))
    for (const name of folders) {
      check(record(root) && !('link' in root) && record(root.files))
      root = root.files[name]
    }
    const unpacked = join(path + '.unpacked', ...folders)
    let remaining = 512 * 1024 * 1024
    function copy(directory: unknown, relative: string) {
      check(record(directory) && record(directory.files) && !('link' in directory))
      for (const [name, entry] of Object.entries(directory.files)) {
        check(name && name !== '.' && name !== '..' && !/[\\/\0]/.test(name))
        check(record(entry) && !('link' in entry))
        const child = join(relative, name)
        const target = join(destination, child)
        if ('files' in entry) {
          mkdirSync(target)
          copy(entry, child)
          continue
        }
        const bytes = entry.size
        check(typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= remaining)
        remaining -= bytes
        if (entry.unpacked === true) {
          const source = join(unpacked, child)
          // Reject symlinks in any component, including the unpacked tree itself.
          check(realpathSync(source) === source)
          const stat = statSync(source)
          check(stat.isFile() && stat.size === bytes)
          copyFileSync(source, target, constants.COPYFILE_EXCL)
        } else {
          check(typeof entry.offset === 'string' && /^\d+$/.test(entry.offset))
          writeFileSync(target, read(8 + size + Number(entry.offset), bytes), { flag: 'wx' })
        }
      }
    }
    copy(root, '')
  } finally {
    closeSync(fd)
  }
}
