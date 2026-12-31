import { describe, expect, it } from 'vitest'
import { extOf, mimeOf } from './audioMime'

describe('extOf/mimeOf', () => {
  it('ekstensi besar-kecil dan tanpa titik', () => {
    expect(extOf('SELAMAT PAGI.MP3')).toBe('mp3')
    expect(extOf('/media/Musik/lagu.OGG')).toBe('ogg')
    expect(extOf('tanpa-ekstensi')).toBe('mp3')
  })

  it('.m4a memakai kontainer mp4', () => {
    expect(mimeOf('/media/lagu.m4a')).toBe('mp4')
    expect(mimeOf('/media/lagu.M4A')).toBe('mp4')
  })

  it('format lain mengikuti ekstensi', () => {
    expect(mimeOf('a.mp3')).toBe('mp3')
    expect(mimeOf('b.ogg')).toBe('ogg')
    expect(mimeOf('c.wav')).toBe('wav')
    expect(mimeOf('d.flac')).toBe('flac')
  })

  it('kontainer non-MIME dipetakan ke yang sah', () => {
    expect(mimeOf('e.oga')).toBe('ogg')
    expect(mimeOf('f.opus')).toBe('ogg')
  })
})
