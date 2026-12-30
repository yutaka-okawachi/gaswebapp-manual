/** Current adopted ja/en style only. Never learn from ja_old or review-workspace columns. */
const MAINTENANCE_STYLE_VERSION = '2026-12-30';
const MAINTENANCE_STYLE_EXAMPLE_TERMS = Object.freeze({
  GM: ['(Anm. f. d. Dirig. ) : Alle Betonungen consequent durchführen', '＋ Zeichen für einzelne gestopfte Töne'],
  RW: ['Farzana und Zemina treten hervor.', 'Die Feen und Geister versammeln sich um beide.'],
  RS: ['drohend', 'gut ausgehalten'],
  Notes: ['Bogen', 'allgemein', 'atmen', 'abwärts', 'AV']
});
/** Notes typography. Keep link destinations opaque, including balanced parentheses. */
function maintenanceNotesReferenceLine_(line, language, inReferences) {
  const ja = language === 'ja', targets = [];
  if (!line.includes('](http') || /[\uE000\uE001]|<[^>]*>|\[\[/.test(line)) return line;
  let start = 0, masked = '';
  for (const m of line.matchAll(/\]\(https?:\/\//g)) {
    let depth = 1, end = m.index + 2;
    while (depth && end < line.length) {
      const ch = line[end++];
      if (ch === '(') depth++;
      if (ch === ')') depth--;
    }
    if (depth || m.index < start) return line;
    masked += line.slice(start, m.index + 1) + '\uE000' + targets.length + '\uE001';
    targets.push(line.slice(m.index + 1, end));
    start = end;
  }
  masked += line.slice(start);
  if (!targets.length || /https?:\/\//.test(masked)) return line;
  const label = ja ? '参照譜：' : 'Reference score: ';
  const score = ja ? /^(?:\[?（?)参照譜[：，]/ : /^(?:\[?\(?)Reference score[:,] /;
  if (!score.test(masked) && (!inReferences || !/^(?:・|- )?\[/.test(masked))) return line;
  if (inReferences) masked = masked.replace(/^(?:・|- )(?=\[)/, '');
  if (score.test(masked)) {
    masked = masked
      .replace(ja ? /^\[（参照譜[：，]([^【\]]+)）\]/ : /^\[\(Reference score[:,] ([^\]]+)\)\]/, label + '[$1]')
      .replace(ja ? /^\[参照譜：/ : /^\[Reference score: /, label + '[')
      .replace(ja ? /^（参照譜[：，](.+?\uE001)）（/ : /^\(Reference score[:,] (.+?\uE001)\.?\) \(/, label + (ja ? '$1（' : '$1 ('))
      .replace(ja ? /^（参照譜[：，](.+)）$/ : /^\(Reference score[:,] (.+)\)(\.?)$/, label + (ja ? '$1' : '$1$2'));
    // Fold a simple page pair into the caption, leaving edition caveats outside.
    masked = masked.replace(/印刷(\d+–\d+)頁／PDF通算(\d+–\d+)頁/g, '印刷 pp. $1／pdf通算 pp. $2');
    const pages = ja ? /\](\uE000\d+\uE001) *（((?:[^（）\uE000]{1,45}，)?(?:印刷 pp?\. [\d–*]+|冒頭頁に印刷番号なし)／(?:pdf|PDF)通算 pp?\. [\d–]+)(?:．([^）]*))?）(?=．|$)/ :
      /\](\uE000\d+\uE001) \(((?:[^()\uE000]{1,60}[;,] )?(?:printed pp?\. [\d–*]+|unnumbered opening page|opening page unnumbered) \/ PDF pp?\. [\d–]+)(?:[;.] (.*))?\)(\.?)(?= |$)/;
    masked = masked.replace(pages, function (_, url, pair, detail, stop) {
      return (ja ? '：' : ': ') + pair + ']' + url + (!detail ? '' : ja ? '（' + detail + '）' : ' (' + detail + ')') + (ja ? '' : stop || '');
    });
  } else if (/^\[[^\]]+\]\uE000\d+\uE001(?: *(?:／|\/|；|;) *\[[^\]]+\]\uE000\d+\uE001)+$/.test(masked)) {
    masked = masked.replace(/\uE001 *(?:／|\/|；|;) *(?=\[)/g, '\uE001\n');
  }
  masked = masked.replace(/\[(Duden|Treccani|PONS|DWDS|Cambridge|Langenscheidt)：/g, '[$1: ')
    .replace(/\b(pp?\.)(?=\d)/g, '$1 ').replace(/PDF通算/g, 'pdf通算');
  return masked.replace(/\uE000(\d+)\uE001/g, function (_, i) { return targets[Number(i)]; });
}

const NOTES_USAGE_STYLE = '補足の本文で用例を指すときは和文で GM の用例，RW の用例，RS の用例，英文で Mahler’s example，Wagner’s example，Richard Strauss’s example とする．[GM]，[RW: Oper]，[RS: Oper] は用例の独立見出しに使い，補足の作曲者名に使わない．器楽と声楽を区別し，歌唱の根拠がない場合は「各声部が演奏に加わる」のように書く．原文・採用訳は守り，解説中の譜面指示は「Langsam」／“Langsam”，和文では「均一な pp で」のように空ける．';

// Only editorial prose and new translations. Never infer a quotation from an apostrophe.
function maintenanceEditorialLine_(line, language, supplement, original) {
  if (/https?:\/\/|www\.|\]\(|<[^>]+>|\[\[|⟦N\d+⟧/.test(line)) return line;
  if (supplement && /^(?:German:|English:|参照譜|（参照譜|Reference score:|\(.*?reference score\b)/i.test(line.trim())) return line;
  const ja = language === 'ja';
  const names = { GM: 'Mahler', 'RW: Oper': 'Wagner', 'RS: Oper': 'Richard Strauss' };
  const protectedText = /《[^》]*》|「[^」]*」|『[^』]*』|„[^“]*“|“[^”]*”|‘[^’]*’|«[^»]*»|`[^`]*`|"[^"]*"|(?<![A-Za-zÄÖÜäöüß0-9])'[^']+'(?![A-Za-zÄÖÜäöüß0-9])/g;
  function prose(part) {
    if (supplement) {
      if (ja) {
        part = part.replace(/\[(GM|RW: Oper|RS: Oper)\] *(?=の(?:用例|実例|訳例))/g, (_, tag) => tag.slice(0, 2) + ' ');
      } else {
        part = part.replace(/(?:\b[Tt]he )?\[(GM|RW: Oper|RS: Oper)\] (?=examples?\b)/g, (_, tag) => names[tag] + '’s ')
          .replace(/\b(GM|RW|RS)['’]s (?=examples?\b)/g, (_, tag) => names[tag === 'GM' ? tag : tag + ': Oper'] + '’s ');
      }
    }
    if (!ja) return part;
    // Avoid breaking compounds, pitch names and notation in quoted originals.
    const term = supplement ? '(?:[A-Za-zÄÖÜäöüß]{2,}|p|f)' : '(?:p{1,5}|f{1,5}|mp|mf|sfz|fp)';
    const jp = '[ぁ-んァ-ヶ一-龯々]';
    return part.replace(new RegExp('(' + jp + ') *(?=' + term + '(?![a-zA-Z0-9]))', 'g'), '$1 ')
      .replace(new RegExp('(?<![a-zA-Z0-9])(' + term + ') *(?=' + jp + ')', 'g'), '$1 ');
  }
  let result = '', end = 0;
  for (const match of line.matchAll(protectedText)) {
    const token = match[0], word = token.slice(1, -1);
    // Supplements can also contain unlabeled transcriptions. Require prose around the quote.
    const left = line.slice(0, match.index), right = line.slice(match.index + token.length);
    const inProse = ja ? /[ぁ-んァ-ヶ一-龯々] *$/.test(left) || /^ *[ぁ-んァ-ヶ一-龯々]/.test(right)
      : /\b(?:until|marking|instruction|direction|marked|example,)\s+$/i.test(left) || /^\s+(?:is|means|indicates)\b/.test(right);
    const direction = /^['"]/.test(token) && /^[A-Za-zÄÖÜäöüß]+(?: [A-Za-zÄÖÜäöüß]+)*$/.test(word) &&
      (supplement ? inProse : String(original || '').includes(token));
    let before = prose(line.slice(end, match.index));
    end = match.index + token.length;
    if (direction && ja) {
      before = before.replace(/([ぁ-んァ-ヶ一-龯々]) +$/, '$1');
      end += (/^ +(?=[ぁ-んァ-ヶ一-龯々])/.exec(line.slice(end)) || [''])[0].length;
    }
    result += before + (direction ? (ja ? '「' + word + '」' : '“' + word + '”') : token);
  }
  return result + prose(line.slice(end));
}

function maintenanceTranslationStyle_(text, language, original) {
  if (!['ja', 'en'].includes(language) || /[\r\n]/.test(text)) return text;
  return maintenanceEditorialLine_(text, language, false, original);
}

function maintenanceNotesLayout_(text, language, protectedTokens) {
  const headings = /^【(?:一般的な意味|General meanings|音楽用語としての訳例|Examples in musical contexts|音楽用語としての意味|Musical meanings?|補足|Usage notes|参考資料|References|語義の参考資料|Lexical reference)】$/;
  const tags = /^\[(?:GM|RW: Oper|RS: Oper)\]$/;
  const music = /^【(?:音楽用語としての訳例|Examples in musical contexts)】$/;
  const lines = text.split('\n'), quoted = [], output = [];
  maintenanceStyleLayoutLines_(text, quoted);
  let section = '', previous = '', gap = 0, fence = '';
  lines.forEach(function (raw, index) {
    let line = raw.replace(/\r$/, '');
    const marker = line.trim().match(/^(`{3,}|~{3,})/);
    const literal = Boolean(quoted[index] || marker || fence);
    if (marker && !quoted[index]) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && line.trim() === marker[1]) fence = '';
    }
    if (!line.trim() && !literal) { gap++; return; }
    if (!literal) {
      if (/^【[^】]+】$/.test(line)) section = line;
      // Blank-fill translations must retain the source's protected tokens on revalidation.
      if (/^【(?:補足|Usage notes|Additional notes|Notes)】$/.test(section) &&
          !quoted[index + 1] && !/^【|^\[(?:GM|RW: Oper|RS: Oper)\]$/.test(line) &&
          !(protectedTokens && protectedTokens.some(token => line.includes(token)))) {
        line = maintenanceEditorialLine_(line, language, true);
      }
      if (language === 'en' && music.test(section) && /^《[^《》]+》(?: (?:Op\. |WWV |TrV )[^《》]*)?$/.test(line) &&
          /^English: /.test(previous)) line = line.replace(/^《([^》]+)》(?: (.+))?$/, function (_, title, number) { return title + (number ? ', ' + number : ''); });
      const refs = /^【(?:参考資料|References|語義の参考資料|Lexical reference)】$/.test(section);
      if (!music.test(section) || /^(?:\[?[（(]?)(?:参照譜|Reference score)/.test(line)) {
        line = maintenanceNotesReferenceLine_(line, language, refs);
      }
      if (/^【(?:一般的な意味|General meanings)】$/.test(section)) line = line.replace(/^([①-⑳])(?=\S)/, '$1 ');
      if (headings.test(line) && !/^⟦N\d+⟧$/.test(previous)) gap = 1;
      else if (headings.test(previous) || tags.test(previous)) gap = 0;
      else if (music.test(section) && (tags.test(line) || (/^German: /.test(line) && !/^Example of the related word /.test(previous)))) gap = 1;
      else if (language === 'ja' && music.test(section) && /^《[^《》]+》(?: (?:Op\. |WWV |TrV ).*)?$/.test(previous) &&
               /^[A-Za-zÄÖÜäöüß]/.test(line) && !line.includes('](')) gap = 1;
      else if (/^(?:参照譜：|Reference score: )/.test(line)) {
        if (/^（参照譜で|^\(.*?(?:location|verified|checked|examples).*?reference score/i.test(previous)) gap = 0;
        else if (previous.includes('](') && !previous.includes('#page=')) gap = 1;
      }
    }
    if (output.length && gap) output.push('');
    output.push(line);
    previous = line.split('\n').pop();
    gap = 0;
  });
  const result = output.join('\n');
  if ((/^[=+@]/.test(result) && !/^[=+@]/.test(text)) || (result.length > 6000 && result !== text) || (!result && text.trim())) throw Error('整形後のNotes本文を確認してください．');
  return result;
}

function maintenanceNotesTags_(value) {
  if (!/^\[[^\]\n]+\](?:, +\[[^\]\n]+\])*$/.test(value)) return value;
  const order = ['[GM]', '[RW: Oper]', '[RS: Oper]'];
  const tags = Array.from(new Set(value.split(/, +/)));
  const primary = order.filter(function (tag) { return tags.includes(tag); });
  return tags.map(function (tag) { return order.includes(tag) ? primary.shift() : tag; }).join(', ');
}

function maintenanceStyleCatalogue_(headword) { return /^(?:AV|TrV)$/i.test(String(headword).trim()); }
function maintenanceStyleProfile_(tab, values) {
  if (tab !== 'Notes') return 'contextual_translation';
  if (maintenanceStyleCatalogue_(values.de)) return 'catalogue';
  if (values.ja) return /【一般的な意味】/.test(values.ja) ? 'dictionary' : 'annotation';
  return String(values.de).trim().split(/\s+/).length <= 5 && String(values.de).length <= 100 ? 'dictionary' : 'annotation';
}
function maintenanceStyleProtectedTransform_(value, transform) {
  // Quoted originals, URL/code, markup and notation remain byte-for-byte unchanged.
  const re = /\[\[score:[^\]\r\n]+\]\]|https?:\/\/[^\s<>"']+|<[^>]+>|`[^`]*`|"[^"\n]*"|(?<![A-Za-z0-9])'[^'\n]*'(?![A-Za-z0-9])|„[^“]*“|“[^”]*”|«[^»]*»|「[^」]*」|『[^』]*』/g;
  const text = String(value); let end = 0, output = '';
  let match;
  while ((match = re.exec(text))) { output += transform(text.slice(end, match.index), false) + match[0]; end = re.lastIndex; }
  return output + transform(text.slice(end), true);
}
function maintenanceStylePunctuation_(value) {
  return maintenanceStyleProtectedTransform_(value, function (part) { return part.replace(/。/g, '．').replace(/、/g, '，'); });
}
function maintenanceStyleSentenceStem_(value) {
  return maintenanceStyleProtectedTransform_(String(value), function (part, last) { return last ? part.replace(/[．。]+$/, '') : part; });
}
function maintenanceStyleSentence_(value) {
  const stem = maintenanceStyleSentenceStem_(value);
  return /https?:\/\/[^\s<>"']+$|\[\[score:[^\]]+\]\]$|`[^`]*`$/.test(stem) ? stem : stem + '．';
}
function maintenanceStyleForeignList_(value) {
  const parts = (Array.isArray(value) ? value : [value || '']).flatMap(function (item) { return String(item).split(/[,，、;\r\n]+/); });
  return Array.from(new Set(parts.map(function (part) { return part.trim(); }).filter(Boolean))).join(', ');
}
/** Structural labels inside a quoted transcription are literal content. Preserve line positions. */
function maintenanceStyleLayoutLines_(text, quotedContinuations) {
  const value = String(text);
  return value.replace(/"[^"]*"|(?<![A-Za-z0-9])'[^']*'(?![A-Za-z0-9])|„[^“]*“|“[^”]*”|‘[^’]*’|«[^»]*»|「[^」]*」|『[^』]*』|`[^`]*`/g,
    function (quoted, offset) {
      if (Array.isArray(quotedContinuations)) {
        const start = value.slice(0, offset).split('\n').length - 1;
        for (let line = 1; line < quoted.split('\n').length; line++) quotedContinuations[start + line] = true;
      }
      return quoted.replace(/[^\r\n]/g, ' ');
    }).split('\n');
}
function maintenanceStyleEquivalents_(text) {
  const result = { english: '', italian: '', groups: [] }, first = String(text || '').trim().split(/\n\s*\n/)[0];
  if (!/^(?:【英】|【伊】|Italian:)/.test(first)) return result;
  if (first.split('\n')[0] === 'Italian:') {
    const candidates = first.split('\n')[1] || '';
    // The current format has one Italian-only list; following prose is not an equivalent.
    if (!candidates.includes(' — ')) {
      const italian = maintenanceStyleForeignList_(candidates);
      result.groups = [{ english: '', italian: italian, plain: true, canonical: candidates === italian }];
      result.italian = italian;
      return result;
    }
    result.groups = first.split('\n').slice(1).map(function (line) {
      const pair = line.match(/^(.+?) — (.+)$/);
      return { english: '', italian: pair ? maintenanceStyleForeignList_(pair[1]) : '', meaning: pair ? pair[2].trim() : '', canonical: Boolean(pair && pair[1] === maintenanceStyleForeignList_(pair[1])) };
    });
    result.italian = maintenanceStyleForeignList_(result.groups.map(function (group) { return group.italian; }));
    return result;
  }
  first.split('\n').forEach(function (line) {
    if (!/^(?:【英】|【伊】|Italian:)/.test(line)) return;
    const english = line.match(/【英】(.*?)(?=／?【伊】|$)/), italian = line.match(/【伊】(.*)$/), enItalian = line.match(/^Italian:\s*(.*)$/);
    const group = { english: english ? maintenanceStyleForeignList_(english[1].replace(/／$/, '')) : '',
      italian: maintenanceStyleForeignList_(italian ? italian[1] : enItalian ? enItalian[1] : '') };
    result.groups.push(group);
  });
  result.english = maintenanceStyleForeignList_(result.groups.map(function (group) { return group.english; }));
  result.italian = maintenanceStyleForeignList_(result.groups.map(function (group) { return group.italian; }));
  return result;
}
function maintenanceStyleKnown_(ja, en) {
  const a = maintenanceStyleEquivalents_(ja), b = maintenanceStyleEquivalents_(en);
  return { english: a.english, italian: maintenanceStyleForeignList_((a.italian || b.italian).replace(/〔[^〕]*〕/g, '')),
    groups: a.groups.length ? a.groups : b.groups };
}
function maintenanceStyleNotesPrefix_(english, italian, headword) {
  if (maintenanceStyleCatalogue_(headword)) return '';
  const en = maintenanceStyleForeignList_(english), it = maintenanceStyleForeignList_(italian);
  return [en ? '【英】' + en : '', it ? '【伊】' + it : ''].filter(Boolean).join('／');
}
function maintenanceStyleNotesBody_(candidate) {
  const meanings = String(candidate.translation || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
  if (meanings.length > 10) throw new Error('一般的な意味は10項目以内にしてください．');
  if (maintenanceStyleCatalogue_(candidate.headword)) {
    return maintenanceStylePunctuation_(meanings.join('\n') + (candidate.comment ? '\n\n' + candidate.comment : ''));
  }
  const numbers = '①②③④⑤⑥⑦⑧⑨⑩';
  const numbered = meanings.map(function (line, i) { return numbers[i] + ' ' + maintenanceStyleSentence_(line.replace(/^[①-⑩]\s*/, '')); }).join('\n');
  const music = String(candidate.musicExamples || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean)
    .map(function (x) { return /^「[^]*」$/.test(x) ? x : '「' + maintenanceStyleSentenceStem_(x) + '」'; }).join('，');
  const part = maintenanceStyleSentenceStem_(String(candidate.partOfSpeech || '').trim()), inflections = maintenanceStyleSentenceStem_(String(candidate.inflections || '').trim());
  const morphology = inflections && part && inflections.includes(part) ? inflections : [part, inflections].filter(Boolean).join('．');
  return maintenanceStylePunctuation_([
    maintenanceStyleNotesPrefix_(candidate.english, candidate.italian, candidate.headword),
    morphology ? maintenanceStyleSentence_(morphology) : '', '【一般的な意味】\n' + numbered,
    music ? '【音楽用語としての訳例】\n' + music : ''
  ].filter(Boolean).join('\n\n') + (candidate.comment ? '\n\n' + candidate.comment : ''));
}
function maintenanceStyleReferenceTokens_(text) {
  return String(text).match(/\[\[score:[^\]\r\n]+\]\]|https?:\/\/[^\s<>"'\)）]+|<\/?[a-zA-Z][^>]*>|《[^》]+》|\[(?!\[)[A-Z][A-Za-z0-9_-]*(?::[^\]\r\n]+)?\]/g) || [];
}
function maintenanceStyleRules_(tab, profile) {
  const common = [
    '新しく書く訳・解説で譜面の語を引用する場合は和文「Langsam」，英文 “Langsam” とする．和文の強弱記号は「均一な pp で」のように前後の日本語との間を半角で空ける．独文原文と収録済みの訳例は維持する．',
    'APIはこの会話や現行シートを自動では知らない．ここに渡すルールと採用済みja/en例だけを様式の根拠にする．',
    '例は書式・粒度だけの見本．例の内容，登場人物，作品，出典，頁や解説を新項目へ流用しない．',
    '日本語の本文は「，」「．」．外国語原文・引用・URL・コード・譜例トークン・HTMLは機械的に変換しない．',
    '固有名詞は原語．作曲者はRS，Hindemith，Bruckner，Karg-Elert等の現行表記を使い，日本語の前後は半角スペースで区切る．',
    '曲名は入力文脈のOthers採用表記を原綴りのまま保持し，入力にない曲名表記・plate番号を補わない．出典・曲・楽章・小節・頁・PDFリンクを捏造しない．',
    '「意味が近い表現を挙げている．」等の一般的な断り書き，独自の参考説明，ボタン用文言を追加しない．項目固有の意味・用法説明は保持する．'
  ];
  if (tab === 'Notes') return common.concat([
    'Notesは辞書本文または項目固有の注記．短訳用の汎用テンプレートでは処理しない．現在のprofile=' + profile + 'に従う．',
    '同義の対応語は半角コンマと空白で列挙し，語義によって英伊の組が異なれば各組を別行に置く．用法の限定や品詞は本文に残す．作品番号は Op. 60，WWV 86B の形にする．原資料の表記は保持する．',
    'Notesは対応語・語形，一般義，音楽用例，補足，参考資料の順で必要な節だけを使う．節の前と別用例の間は空行1行，見出し直後と同一用例内は空行なし．丸数字の直後に半角空白を置く．日本語の一般義の末尾は「．」．',
    '補足見出しは【補足】／【Usage notes】．既存資料は独立した文献ごとに1行．参照譜：または Reference score: はリンクの外，確認位置の直後は空行なし．新しい資料やURLは作らない．',
    '日本語の外国語列挙は【英】…／【伊】…から開始し，「対応する表現：」を付けない．列挙の区切りはASCII comma+space ", "．',
    '英語本文に英語対応の列挙は不要．根拠のある既存または新規提案のイタリア語対応はItalian:ブロックを先頭に置く．Corresponding expressions:は不要．',
    '複数行・複数義に分かれた既存のイタリア語対応はknown_equivalents.groupsを見てすべて保持する．英語本文は先頭をItalian:だけの独立行とし，次の1行にイタリア語候補だけをASCII comma+spaceで列挙する．対応語の後にダッシュと英語の意味を付けない．一般的な意味・文法説明・固有注記・原文使用例と英訳は本文の該当箇所に保持し，形式のために追加や削除をしない．',
    '既存本文の英訳・注記では元々ない英伊対応を形式のために追加しない．ただしnew_dictionary=trueの新規辞書項目は別で，見出し語そのものの確かな英伊対応をnotes_supportに根拠説明付きで提案する．空欄だからという理由だけで省略しない．不確かな対応は保留し，模範例の対応語を流用しない．',
    '新規辞書項目の音楽用例を出典別に分ける場合，独立した見出しは[GM]，[RW: Oper]，[RS: Oper]を使う．sourceとusage_idsで確認できる採用実例の範囲だけを示し，文中の出典記号・譜例・URL・引用・HTMLは変更しない．',
    '新規Notesの音楽用語としての訳例では，原文使用例とその訳だけで伝わる箇所はその対だけを示す．「舞台指示では〜を表す使用例がある」等，続く用例の内容を先取り・言い換える説明的な導入文は付けない．日本語・英語とも同じ方針にする．',
    'ただし個別の用例だけでは伝わらない奏法上の意味・条件等，入力に根拠のある必要な情報は保持し，説明を一律に削らない．原文使用例は渡された採用実例の原文を保持し，その文脈に忠実な訳と対応させる．原文・使用例・出典・使用箇所や根拠を作り足さない．既存本文や保存済み草案をこの方針で自動改稿しない．',
    'AV/TrV等の作品目録略号に対応表現欄を作らない．',
    profile === 'dictionary' ? '辞書項目は一般義と音楽語義を区別する．新規日本語は【一般的な意味】，英語は【General meanings】を置く．usage_examplesがあれば【音楽用語としての訳例】／【Examples in musical contexts】で使用文脈ごとの訳を扱う．英語欄ではすべての実例の原文にGerman:，英訳にEnglish:を付け，例ごとに空行を置く．ラベル後の同じ段落の各行は同じ原文・英訳の続きとして改行を保持する．空行・出典見出し・節見出しを区切りとし，新しい用例はGerman:／English:を付けて始める．同じ段落内の無ラベル行が英訳の続きか別例かは推測しない．引用内の改行も保持する．必要な奏法説明は【Usage notes】へ保持する．ラベル以外の原文・訳・出典は書式のために作り替えない．一語訳だけで済ませず，渡された原文使用例と文脈に合う訳を示す．弦名・開放弦・調弦・奏法等の違いも，用例と訳で伝わる内容を重ねて説明しない．既存本文の英訳は段落・意味の粒度を保持し，新しい解説を足さない．' : '既存の項目固有説明・注記の構成を保持する．不要な辞書見出しや意味区分を一律に足さない．'
  ]);
  return common.concat([
    tab + 'の原文翻訳．Notes風の【一般的な意味】・外国語対応欄・長い辞書解説を追加しない．',
    '短い語句は採用例同様に短い訳語・演奏指示とし，括弧・段落・文末は原文と現行例の粒度に合わせる．短い指示句に句点を一律追加しない．',
    tab === 'GM' ? 'GMのdataは入力された使用箇所の文脈だけに使い，楽器・小節や指示対象を推測して追加しない．' : tab + 'のOper/Aufzug/Szene/page/whom/whom_enをこのタブの文脈として使う．別作品・別タブから人物や指示対象を増減しない．'
  ]);
}
function maintenanceStyleExamples_(book, tab, excludedRow, profile) {
  const sheet = book.getSheetByName(tab), terms = MAINTENANCE_STYLE_EXAMPLE_TERMS[tab];
  if (!sheet || !terms) throw new Error('現行採用例を確認できません．');
  const count = Math.min(tab === 'Notes' ? 2000 : 200, Math.max(0, sheet.getLastRow() - 1));
  const rows = namedSheetRead_(sheet, ['de', 'ja', 'en'], 2, count).values;
  const examples = [];
  const wanted = tab === 'Notes' && profile === 'catalogue' ? ['AV'] : terms.filter(function (term) { return term !== 'AV'; });
  wanted.forEach(function (term) {
    if (examples.length >= 2) return;
    const index = rows.findIndex(function (r, i) { return r[0] === term && i + 2 !== excludedRow && r[1] && r[2]; });
    if (index < 0) return;
    const row = rows[index];
    const ja = profile === 'catalogue' ? String(row[1]).split(/\n\s*\n/)[0] : String(row[1]);
    const en = profile === 'catalogue' ? String(row[2]).split(/\n\s*\n/)[0] : String(row[2]);
    if (ja.length > 700 || en.length > 900 || /https?:|\S+@\S+|対応する表現：|Corresponding expressions:|意味が近い表現を挙げ/.test(ja + en)) return;
    examples.push({ de: term, ja: ja, en: en, purpose: 'style_only', columns: 'current ja/en', excerpt: profile === 'catalogue' });
  });
  if (!examples.length) throw new Error('安全な現行ja/en採用例が見つかりません．原文・訳文と見出しを確認してください．');
  return examples;
}
function maintenanceStyleValidate_(text, language, options) {
  const value = String(text), basis = String(options.basis || ''), notes = options.tab === 'Notes';
  let prose = '';
  maintenanceStyleProtectedTransform_(value, function (part) { prose += part; return part; });
  if (/対応する表現\s*[:：]|Corresponding expressions\s*:/i.test(prose)) throw new Error('対応表現の前置きは現行書式では使用しません．');
  const disclaimer = /意味が近い表現を挙げている|意味の近い表現を挙げている|用法に応じて，意味が近い表現を挙げている|expressions? (?:with|of) similar meanings? (?:are|have been) (?:listed|given)|these expressions are similar in meaning|the choice depends on the sense and context/i;
  if (disclaimer.test(prose)) throw new Error('一般的な断り書きを追加しないでください．');
  if (language === 'ja') {
    const withoutLists = value.split('\n').filter(function (line) { return !/^(?:【英】|【伊】)/.test(line); }).join('\n');
    if (maintenanceStylePunctuation_(withoutLists) !== withoutLists) throw new Error('日本語本文の句読点は「，」「．」にしてください（引用・URL等は保持）．');
    if (/[\u3040-\u30ff\u3400-\u9fff][,.]|[,.][\u3040-\u30ff\u3400-\u9fff]/.test(prose.split('\n').filter(function (line) { return !/^(?:【英】|【伊】)/.test(line); }).join('\n'))) throw new Error('日本語本文にASCIIの句読点を一律使用しないでください．');
    const unquoted = maintenanceStyleProtectedTransform_(value, function (part) { return part.replace(/シュトラウス|ヒンデミット|ブルックナー|カルク[＝・\-]?エラート/g, '\u0001'); });
    if (unquoted.includes('\u0001')) throw new Error('作曲者の固有名詞は現行の原語表記にしてください．');
    if (/[\u3040-\u30ff\u3400-\u9fff](?:RS|Hindemith|Bruckner|Karg-Elert)|(?:RS|Hindemith|Bruckner|Karg-Elert)[\u3040-\u30ff\u3400-\u9fff]/.test(prose)) throw new Error('日本語と原語の固有名詞の間に半角スペースを入れてください．');
  }
  if (/\bplate\s*(?:no\.?|number|\d)|プレート番号/i.test(value) && !/\bplate\b|プレート番号/i.test(basis)) throw new Error('plate番号を付け足さないでください．');
  if (!notes) {
    if (/^(?:訳(?:文)?|日本語訳|Translation|Meaning|意味|説明)\s*[:：]/i.test(value) && !/^(?:訳(?:文)?|日本語訳|Translation|Meaning|意味|説明)\s*[:：]/i.test(basis)) throw new Error('訳文に独自の見出しを付け足さないでください．');
    if (/【(?:一般的な意味|音楽用語としての訳例|英|伊)】|Italian:|General meanings|Musical translation examples|Examples in musical contexts/.test(value)) throw new Error('演奏指示にNotes用の辞書書式を追加しないでください．');
    const short = String(options.de || '').length < 80 && String(options.de || '').trim().split(/\s+/).length <= 4 && !/[.!?;:]\s*$/.test(String(options.de || '')) && !/\n/.test(basis);
    if (short && (/\n/.test(value) || value.length > Math.max(100, basis.length * 5))) throw new Error('短い演奏指示に冗長な説明を追加しないでください．');
    if (language === 'ja' && short && /[．。.]$/.test(value) && !/[．。.]$/.test(basis)) throw new Error('短い指示句の文末に句点を一律追加しないでください．');
    return text;
  }
  const equivalents = maintenanceStyleEquivalents_(value), known = options.known || { english: '', italian: '' };
  if (/^\s*[(（]≒/.test(value)) throw new Error('旧様式の対応語行ではなく現行の【英】／【伊】書式を使用してください．');
  if (maintenanceStyleCatalogue_(options.de) && /【英】|【伊】|^Italian:|^English:/m.test(prose)) throw new Error('作品目録略号に対応表現欄は不要です．');
  if (language === 'en' && /【英】|【伊】/m.test(prose)) throw new Error('英語本文に英語対応の列挙は不要です．');
  let newMusicExamples = 0;
  if (language === 'en') {
    let musical = false, newMusical = false, german = false, fence = null, newGroup = false, groupExamples = 0, continuing = false;
    const quotedContinuations = [], layoutLines = maintenanceStyleLayoutLines_(value, quotedContinuations);
    value.split('\n').forEach(function (line, index) {
      const heading = layoutLines[index].trim(), delimiter = line.trim().match(/^(`{3,}|~{3,})/);
      if (delimiter) {
        if (!fence) fence = delimiter[1];
        else if (delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && line.trim() === delimiter[1]) fence = null;
        return;
      }
      if (fence) return;
      if (!line.trim()) {
        if (!quotedContinuations[index]) continuing = false;
        return;
      }
      if (musical && /^(?:\[[A-Z][^\]\r\n]+\]|GM|RW: Oper|RS: Oper)$/.test(heading)) {
        if (german) throw new Error('出典をまたぐ前にGerman:の原文とEnglish:の訳を対応させてください．');
        if (newMusical && newGroup && !groupExamples) throw new Error('新形式の各出典にGerman:とEnglish:の用例を示してください．');
        newGroup = newMusical;
        groupExamples = 0;
        continuing = false;
        return;
      }
      if (/^【[^】]+】$/.test(heading)) {
        if (newMusical && newGroup && !groupExamples) throw new Error('新形式の各出典にGerman:とEnglish:の用例を示してください．');
        if (german) throw new Error('German: の原文には対応するEnglish:の訳を付けてください．');
        musical = /^【(?:Musical translation examples|Examples in musical contexts)】$/.test(heading);
        newMusical = heading === '【Examples in musical contexts】';
        newGroup = false;
        groupExamples = 0;
        continuing = false;
        return;
      }
      if (/^(?:German|English):/.test(layoutLines[index])) {
        if (!musical || !/^(?:German|English): \S/.test(line)) throw new Error('German:／English:は音楽用例内の原文と訳に使ってください．');
        continuing = true;
        if (line.startsWith('German:')) {
          if (german) throw new Error('German: の原文には対応するEnglish:の訳を付けてください．');
          german = true;
        } else {
          if (!german) throw new Error('English: の訳には対応するGerman:の原文を付けてください．');
          german = false;
          if (newMusical) { newMusicExamples++; groupExamples++; }
        }
        return;
      }
      // Unmarked lines in the same paragraph continue the labelled field; do not guess their language.
      // A blank line or source/section heading starts a new block that needs an explicit label.
      if (newMusical && !continuing && !(quotedContinuations[index] && !heading)) throw new Error('新しい用例段落にはGerman:とEnglish:を付けてください．必要な説明は【Usage notes】へ保持してください．');
    });
    if (newMusical && newGroup && !groupExamples) throw new Error('新形式の各出典にGerman:とEnglish:の用例を示してください．');
    if (german) throw new Error('German: の原文には対応するEnglish:の訳を付けてください．');
  }
  if (/【英】|【伊】|^Italian:/m.test(prose)) {
    const first = value.split('\n')[0];
    const expected = language === 'ja' ? maintenanceStyleNotesPrefix_(equivalents.english, equivalents.italian, options.de) : 'Italian: ' + equivalents.italian;
    const grouped = language === 'en' && first === 'Italian:';
    if (grouped && (!equivalents.groups.length || equivalents.groups.some(function (group) { return !group.italian || (!group.plain && !group.meaning) || !group.canonical; }))) throw new Error('Italian:の下には正しいイタリア語対応をASCII comma+spaceで列挙してください．');
    if ((!grouped && first !== expected) || !expected.trim()) throw new Error('外国語列挙は現行の先頭行とASCII comma+spaceで記述してください．');
    if (options.restrictEquivalents && ((equivalents.english && equivalents.english !== known.english) || (equivalents.italian && equivalents.italian !== known.italian))) throw new Error('根拠のない英伊対応を追加しないでください．');
  }
  if (language === 'en' && known.italian && !maintenanceStyleCatalogue_(options.de) && (equivalents.italian !== known.italian || !/^Italian:(?: |\n)/.test(value))) throw new Error('入力にあるイタリア語対応をItalian:で保持してください．');
  if (options.requireEquivalents && language === 'ja' && (known.english || known.italian) &&
      !value.startsWith(maintenanceStyleNotesPrefix_(known.english, known.italian, options.de) + '\n')) throw new Error('確認用の英伊対応語案を日本語本文の先頭に保持してください．');
  if (options.newBody && options.profile === 'dictionary' && !value.includes(language === 'ja' ? '【一般的な意味】' : '【General meanings】')) throw new Error('新規Notesの辞書本文に一般的な意味の見出しがありません．');
  if (language === 'en' && options.requireMusicExamples && value.includes('【Examples in musical contexts】') && !newMusicExamples) throw new Error('音楽用例にはGerman:とEnglish:で原文と訳を示してください．');
  if (options.requireMusicExamples && !(language === 'ja' ? value.includes('【音楽用語としての訳例】') : /(?:^|\n)【(?:Musical translation examples|Examples in musical contexts)】(?:\n|$)/.test(value))) throw new Error('採用実例を踏まえた音楽用語の訳例を確認してください．');
  return text;
}
