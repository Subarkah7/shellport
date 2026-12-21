import { describe, expect, it } from 'vitest'
import { CSV_TEMPLATE, parseCsvRows, parseHostsCsv } from '../../src/main/import/csv'

describe('CSV rows', () => {
  it('handles quotes, escaped quotes, embedded newlines, CRLF, and BOM', () => {
    expect(parseCsvRows('﻿a,"b,c","say ""hi"""\r\n"multi\nline",x,\r\n', ',')).toEqual([
      ['a', 'b,c', 'say "hi"'],
      ['multi\nline', 'x', '']
    ])
  })
})

describe('hosts CSV', () => {
  it('parses the template', () => {
    const { hosts, errors } = parseHostsCsv(CSV_TEMPLATE, 'me')
    expect(errors).toEqual([])
    expect(hosts).toEqual([
      {
        row: 2,
        label: 'web-prod-1',
        hostname: '10.0.0.5',
        port: 22,
        username: 'deploy',
        group: 'Production',
        tags: ['web', 'prod']
      }
    ])
  })

  it('accepts semicolon delimiters, column aliases, and defaults', () => {
    const { hosts } = parseHostsCsv('Host;User;Tag\napi.example.com;;Prod|API\n', 'me')
    expect(hosts[0]).toMatchObject({
      label: 'api.example.com',
      hostname: 'api.example.com',
      port: 22,
      username: 'me',
      group: null,
      tags: ['prod', 'api']
    })
  })

  it('reports per-row errors without dropping valid rows', () => {
    const { hosts, errors } = parseHostsCsv(
      'label,hostname,port\nok,1.2.3.4,22\nbad-port,5.6.7.8,99999\nno-host,,22\nweird,"a b",22\n',
      'me'
    )
    expect(hosts.map((h) => h.label)).toEqual(['ok'])
    expect(errors).toEqual([
      'Baris 3: port "99999" tidak valid',
      'Baris 4: hostname kosong',
      'Baris 5: hostname "a b" tidak valid'
    ])
  })

  it('requires a hostname column', () => {
    expect(parseHostsCsv('label,port\nx,22\n', 'me').errors).toEqual([
      'Header CSV harus punya kolom "hostname"'
    ])
  })
})
