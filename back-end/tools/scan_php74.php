<?php
/**
 * สแกนหาไวยากรณ์/ฟังก์ชันที่ต้องใช้ PHP 8.0+ ใน back-end — เซิร์ฟเวอร์จริง (api.vcnet.com ผ่าน Apache) ใช้ PHP 7.4.33
 * รันบนเครื่องพัฒนาด้วย PHP 8.x ก่อนอัปโหลดทุกครั้ง:  php tools/scan_php74.php   (อ่านอย่างเดียว ไม่ต้องอัปขึ้นเซิร์ฟเวอร์)
 * หมายเหตุ: เป็นการสแกนด้วย tokenizer ไม่ใช่การรันบน 7.4 จริง — ถ้าทำได้ให้ลอง php -l ด้วย 7.4 CLI ด้วย
 */
$root = dirname(__DIR__);
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
$funcs = ['preg_last_error_msg', 'str_contains', 'str_starts_with', 'str_ends_with', 'array_is_list', 'get_debug_type', 'get_resource_id', 'fdiv', 'mb_str_pad', 'json_validate', 'array_find', 'array_any', 'array_all'];
$hits = [];
foreach ($it as $f) {
    if (substr($f->getFilename(), -4) !== '.php') continue;
    $path = str_replace('\\', '/', $f->getPathname());
    $rel = substr($path, strlen($root) + 1);
    $src = file_get_contents($path);
    $tokens = token_get_all($src);
    $line = 1;
    $n = count($tokens);
    for ($i = 0; $i < $n; $i++) {
        $t = $tokens[$i];
        if (is_array($t)) {
            $line = $t[2];
            $name = token_name($t[0]);
            if (in_array($t[0], [T_MATCH, T_NULLSAFE_OBJECT_OPERATOR, T_ATTRIBUTE, T_READONLY, T_ENUM], true)) {
                $hits[] = "$rel:$line ใช้ {$name} (PHP 8+)";
            }
            if ($t[0] === T_STRING && in_array(strtolower($t[1]), $funcs, true) && ($tokens[$i + 1] ?? '') === '(' ) {
                $hits[] = "$rel:$line เรียกฟังก์ชัน {$t[1]}() (PHP 8+)";
            }
            if ($t[0] === T_CATCH) {
                // catch (Type) โดยไม่มีตัวแปร = PHP 8.0
                $j = $i + 1; $depth = 0; $hasVar = false;
                for (; $j < $n; $j++) {
                    $x = $tokens[$j];
                    if ($x === '(') $depth++;
                    elseif ($x === ')') { $depth--; if ($depth === 0) break; }
                    elseif (is_array($x) && $x[0] === T_VARIABLE) $hasVar = true;
                }
                if (!$hasVar) $hits[] = "$rel:$line catch ไม่มีตัวแปร (PHP 8.0+)";
            }
            if ($t[0] === T_THROW) {
                // throw เป็น expression (ตามหลัง ?? / => / ?: ) = PHP 8.0
                $p = $i - 1; while ($p >= 0 && is_array($tokens[$p]) && $tokens[$p][0] === T_WHITESPACE) $p--;
                $prev = $tokens[$p] ?? '';
                $ps = is_array($prev) ? $prev[1] : $prev;
                if (in_array($ps, ['??', '=>', '?', ':', '||', '&&', 'or', 'and'], true)) $hits[] = "$rel:$line throw เป็นนิพจน์ (PHP 8.0+)";
            }
            if ($t[0] === T_FUNCTION) {
                // พารามิเตอร์: promotion (public/private/protected ในวงเล็บ), union type (|), mixed, trailing comma
                $j = $i + 1; while (is_array($tokens[$j] ?? null) && in_array($tokens[$j][0], [T_WHITESPACE, T_STRING], true)) $j++;
                if (($tokens[$j] ?? '') === '&') $j++;
                // หา '(' ถัดไป
                while ($j < $n && $tokens[$j] !== '(') $j++;
                if ($j >= $n) continue;
                $depth = 0; $last = ''; $sig = '';
                for (; $j < $n; $j++) {
                    $x = $tokens[$j];
                    $s = is_array($x) ? $x[1] : $x;
                    if ($x === '(') $depth++;
                    elseif ($x === ')') { $depth--; if ($depth === 0) break; }
                    if (is_array($x) && in_array($x[0], [T_PUBLIC, T_PRIVATE, T_PROTECTED], true) && $depth === 1) $hits[] = "$rel:{$x[2]} constructor promotion (PHP 8.0+)";
                    if ($s === '|' && $depth === 1) $hits[] = "$rel:$line union type ในพารามิเตอร์ (PHP 8.0+)";
                    if (is_array($x) && $x[0] === T_STRING && strtolower($x[1]) === 'mixed' && $depth === 1) $hits[] = "$rel:{$x[2]} type mixed (PHP 8.0+)";
                    if (!(is_array($x) && $x[0] === T_WHITESPACE)) { $prevNon = $last; $last = $s; }
                    if ($x === ')' && $depth === 0 && $prevNon === ',') $hits[] = "$rel:$line trailing comma ในพารามิเตอร์ (PHP 8.0+)";
                }
                // return type: union / mixed / static
                $k = $j + 1; $rt = '';
                while ($k < $n && $tokens[$k] !== '{' && $tokens[$k] !== ';') { $rt .= is_array($tokens[$k]) ? $tokens[$k][1] : $tokens[$k]; $k++; }
                if (preg_match('/\|/', $rt) || preg_match('/:\s*(mixed|static|never)\b/i', $rt)) $hits[] = "$rel:$line return type '" . trim($rt) . "' (PHP 8.0+)";
            }
        }
    }
    // ข้อความ: named arguments, ::class บนวัตถุ ฯลฯ ค้นแบบตัวอักษร (หยาบ)
    if (preg_match_all('/\b\w+\(\s*\w+:\s*[^:\s]/', $src, $m, PREG_OFFSET_CAPTURE)) {
        foreach ($m[0] as $mm) { $ln = substr_count(substr($src, 0, $mm[1]), "\n") + 1; $hits[] = "$rel:$ln อาจเป็น named argument: " . trim($mm[0]); }
    }
}
$hits = array_values(array_unique($hits));
echo $hits ? implode("\n", $hits) . "\n" : "ไม่พบไวยากรณ์/ฟังก์ชันเฉพาะ PHP 8 ที่ตรวจได้\n";
