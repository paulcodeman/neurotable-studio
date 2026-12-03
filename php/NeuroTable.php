<?php
declare(strict_types=1);

namespace NeuroTable;

use InvalidArgumentException;
use JsonException;
use Normalizer;
use RuntimeException;

/** Load a NeuroTable Studio export once, then reuse it for the entire import. */
final class Model
{
    private const FORMAT = 'neurotable-int8-v1';
    private const MAX_JSON_BYTES = 2_000_000;
    private const MAX_TEXT_BYTES = 262_144;
    private const JS_TRIM = '[\x{0009}-\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]';

    private function __construct(
        private readonly int $dimensions,
        private readonly array $labels,
        private readonly array $scales,
        private readonly array $bias,
        private readonly string $bytes,
    ) {}

    /** Use a trusted local path, not a path or URL taken from a request. */
    public static function fromFile(string $path): self
    {
        if (!is_file($path) || !is_readable($path)) {
            throw new InvalidArgumentException('Cannot read local NeuroTable model.');
        }
        $json = @file_get_contents($path, false, null, 0, self::MAX_JSON_BYTES + 1);
        if ($json === false) {
            throw new InvalidArgumentException('Cannot read local NeuroTable model.');
        }
        return self::fromJson($json);
    }

    public static function fromJson(string $json): self
    {
        if (PHP_INT_SIZE !== 8 || !extension_loaded('intl') || !extension_loaded('mbstring')) {
            throw new RuntimeException('NeuroTable requires 64-bit PHP with intl and mbstring.');
        }
        if (strlen($json) > self::MAX_JSON_BYTES) {
            throw new InvalidArgumentException('NeuroTable model exceeds the size limit.');
        }
        try {
            $m = json_decode($json, false, 8, JSON_THROW_ON_ERROR);
        } catch (JsonException $e) {
            throw new InvalidArgumentException('Invalid NeuroTable JSON.', 0, $e);
        }
        if (!is_object($m) || ($m->format ?? null) !== self::FORMAT ||
            !is_int($m->d ?? null) || $m->d < 1 || $m->d > 16384 ||
            !is_array($m->labels ?? null) || count($m->labels) < 2 || count($m->labels) > 80) {
            throw new InvalidArgumentException('Unsupported NeuroTable model.');
        }
        foreach ($m->labels as $label) {
            if (!is_string($label) || $label === '' || strlen(self::utf16($label)) > 240) {
                throw new InvalidArgumentException('Invalid NeuroTable category.');
            }
        }
        if (count(array_unique($m->labels, SORT_STRING)) !== count($m->labels)) {
            throw new InvalidArgumentException('Duplicate NeuroTable categories.');
        }
        foreach (['scale', 'bias'] as $key) {
            if (!is_array($m->$key ?? null) || count($m->$key) !== count($m->labels)) {
                throw new InvalidArgumentException('Invalid NeuroTable parameters.');
            }
            foreach ($m->$key as $v) {
                if ((!is_float($v) && !is_int($v)) || !is_finite($v) || abs($v) > 1e8 || ($key === 'scale' && $v <= 0)) {
                    throw new InvalidArgumentException('Invalid NeuroTable parameter.');
                }
            }
        }
        $length = $m->d * count($m->labels);
        if (!is_string($m->weights ?? null) || strlen($m->weights) !== 4 * (int) ceil($length / 3)) {
            throw new InvalidArgumentException('Invalid NeuroTable weight size.');
        }
        $bytes = base64_decode($m->weights, true);
        if ($bytes === false || strlen($bytes) !== $length) {
            throw new InvalidArgumentException('Invalid NeuroTable weights.');
        }
        return new self($m->d, $m->labels, $m->scale, $m->bias, $bytes);
    }

    /** @return list<array{label:string,score:float}> Descending score; [] for text without features. */
    public function predict(string $text, int $limit = 3): array
    {
        if (strlen($text) > self::MAX_TEXT_BYTES || !mb_check_encoding($text, 'UTF-8')) {
            throw new InvalidArgumentException('Expected valid UTF-8 text up to 256 KiB.');
        }
        if ($limit < 1 || $limit > 80) {
            throw new InvalidArgumentException('Expected between 1 and 80 results.');
        }
        $x = self::features($text, $this->dimensions);
        if ($x === []) {
            return [];
        }
        $logits = [];
        foreach ($this->labels as $k => $label) {
            $sum = $this->bias[$k];
            $offset = $k * $this->dimensions;
            foreach ($x as $i => $value) {
                $q = ord($this->bytes[$offset + $i]);
                $sum += ($q < 128 ? $q : $q - 256) * $value * $this->scales[$k];
            }
            $logits[] = $sum;
        }
        $max = max($logits);
        $exp = array_map(static fn ($z) => exp($z - $max), $logits);
        $total = array_sum($exp);
        $rank = [];
        foreach ($this->labels as $k => $label) {
            $rank[] = ['label' => $label, 'score' => $exp[$k] / $total];
        }
        usort($rank, static fn ($a, $b) => $b['score'] <=> $a['score']);
        return array_slice($rank, 0, $limit);
    }

    /** @return array{category:?string,score:?float,needs_review:bool,top:array} */
    public function classify(string $text, float $threshold = 0.65): array
    {
        if (!is_finite($threshold) || $threshold < 0 || $threshold > 1) {
            throw new InvalidArgumentException('Expected threshold between 0 and 1.');
        }
        $top = $this->predict($text);
        return [
            'category' => $top[0]['label'] ?? null,
            'score' => $top[0]['score'] ?? null,
            'needs_review' => $top === [] || $top[0]['score'] < $threshold,
            'top' => $top,
        ];
    }

    /** @internal Shared browser-compatible normalization for Neuro Lab inference. */
    public static function normalizeText(string $text): string
    {
        $text = Normalizer::normalize($text, Normalizer::FORM_KC);
        if ($text === false) {
            throw new InvalidArgumentException('Cannot normalize input.');
        }
        // ECMAScript lowercasing handles contextual Greek sigma and dotted I.
        // Perform those two mappings explicitly across PHP 8.2 and newer.
        if (str_contains($text, 'Σ')) {
            $text = preg_replace('/((?:(?!\p{Case_Ignorable})\p{Cased})\p{Case_Ignorable}*+)Σ(?!\p{Case_Ignorable}*+(?:(?!\p{Case_Ignorable})\p{Cased}))/u', '$1ς', $text)
                ?? throw new RuntimeException('Cannot normalize Greek sigma with this PCRE build.');
        }
        $text = mb_convert_case(str_replace('İ', "i\u{0307}", $text), MB_CASE_LOWER_SIMPLE, 'UTF-8');
        $text = str_replace('ё', 'е', $text);
        return preg_replace('/^'.self::JS_TRIM.'+|'.self::JS_TRIM.'+$/uD', '', $text) ?? $text;
    }

    private static function utf16(string $s): string
    {
        return mb_convert_encoding($s, 'UTF-16LE', 'UTF-8');
    }

    /** Hash the UTF-16 code units used by the browser's Math.imul FNV scheme. */
    private static function hash(string $utf16, int $length): int
    {
        $h = 2166136261;
        for ($i = 0, $n = strlen($utf16); $i < $n; $i += 2) {
            $h = (($h ^ (ord($utf16[$i]) | (ord($utf16[$i + 1]) << 8))) * 16777619) & 0xFFFFFFFF;
        }
        return $h % $length;
    }

    /** Split like JS Array.from, preserving a lone UTF-16 unit at the slice boundary. */
    private static function codepoints(string $s): array
    {
        $parts = [];
        for ($i = 0, $n = strlen($s); $i < $n;) {
            $h = ord($s[$i + 1]);
            $size = ($h >= 0xD8 && $h <= 0xDB && $i + 3 < $n &&
                ord($s[$i + 3]) >= 0xDC && ord($s[$i + 3]) <= 0xDF) ? 4 : 2;
            $parts[] = substr($s, $i, $size);
            $i += $size;
        }
        return $parts;
    }

    private static function features(string $s, int $dimensions): array
    {
        if (preg_match_all('/[\p{L}\p{N}]+/u', self::normalizeText($s), $matches) === false) {
            throw new RuntimeException('Cannot tokenize input.');
        }
        $tokens = array_map(static fn ($token) => substr(self::utf16($token), 0, 160), array_slice($matches[0], 0, 100));
        $features = [];
        $add = static function (string $encoded, float $weight) use (&$features, $dimensions): void {
            $index = self::hash($encoded, $dimensions);
            $features[$index] = ($features[$index] ?? 0) + $weight;
        };
        foreach ($tokens as $i => $token) {
            $add("w\0".$token, 1.8);
            if ($i > 0) {
                $add("b\0".$tokens[$i - 1]." \0".$token, 1.4);
            }
            $p = self::codepoints("^\0".$token."$\0");
            for ($n = 2; $n <= 4; $n++) {
                for ($j = 0, $last = count($p) - $n; $j <= $last; $j++) {
                    $add("c\0".implode(array_slice($p, $j, $n)), 0.45);
                }
            }
        }
        if ($features === []) {
            return [];
        }
        $sum = 0.0;
        foreach ($features as $v) {
            $sum += $v * $v;
        }
        $mag = sqrt($sum);
        foreach ($features as &$v) {
            $v /= $mag;
        }
        return $features;
    }
}
