import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const html = readFileSync('index.html', 'utf8')

describe('index.html', () => {
  it('declara español, evita la traducción automática y titula la página', () => {
    expect(html).toMatch(/<html[^>]*\blang="es"/)
    expect(html).toMatch(/<html[^>]*\btranslate="no"/)
    expect(html).toMatch(/<meta\s+name="google"\s+content="notranslate"\s*\/?>/)
    expect(html).toMatch(/<title>CarniFlow<\/title>/)
  })
})
