import { describe, expect, it } from 'vitest';
import zlib from 'zlib';
import { paragraphsFromDocumentXml, readDocxParagraphs, readZipEntry } from './docxParagraphs.mjs';

/** Minimal zip writer for the tests: one local header + central record per entry. */
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, deflate } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const raw = Buffer.from(data, 'utf8');
    const body = deflate ? zlib.deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, end]);
}

const XML = '<w:document><w:body>'
  + '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>[2] </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Senior &amp; Link</w:t></w:r></w:p>'
  + '<w:p/>'
  + '<w:p w:rsidR="1"><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>caf&#233; &#x2014; x</w:t></w:r></w:p>'
  + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  + '</w:body></w:document>';

describe('paragraphsFromDocumentXml', () => {
  it('joins runs, keeps tabs and breaks, decodes entities, and reads table cells', () => {
    expect(paragraphsFromDocumentXml(XML)).toEqual(['[2] Senior & Link', 'a\tb\ncafé — x', 'cell']);
  });
});

describe('readZipEntry', () => {
  const zip = makeZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: XML, deflate: true },
  ]);

  it('reads stored and deflated entries', () => {
    expect(readZipEntry(zip, '[Content_Types].xml').toString()).toBe('<Types/>');
    expect(readZipEntry(zip, 'word/document.xml').toString()).toBe(XML);
  });

  it('reads the paragraphs of a docx', () => {
    expect(readDocxParagraphs(zip)[0]).toBe('[2] Senior & Link');
  });

  it('fails clearly on a missing entry and on a non-zip buffer', () => {
    expect(() => readZipEntry(zip, 'word/styles.xml')).toThrow(/not found/);
    expect(() => readZipEntry(Buffer.from('plain text, definitely not a zip archive'), 'x')).toThrow(/not a zip/);
  });
});
