<?php
declare(strict_types=1);

namespace NeuroTable;

require_once __DIR__ . '/../NeuroTable.php';

use InvalidArgumentException;
use JsonException;
use RuntimeException;

/** Predict whether two catalog records refer to one product; does not merge them. */
final class MatchModel
{
    private function __construct(private readonly array $weights, private readonly float $bias) {}

    public static function fromFile(string $trustedPath): self
    {
        if (!is_file($trustedPath) || !is_readable($trustedPath)) {
            throw new InvalidArgumentException('Cannot read local NeuroMatch model.');
        }
        $json = @file_get_contents($trustedPath, false, null, 0, 50_001);
        if ($json === false) {
            throw new InvalidArgumentException('Cannot read local NeuroMatch model.');
        }
        return self::fromJson($json);
    }

    public static function fromJson(string $json): self
    {
        if (!extension_loaded('intl') || !extension_loaded('mbstring')) {
            throw new RuntimeException('NeuroMatch needs intl and mbstring.');
        }
        if (strlen($json) > 50_000) {
            throw new InvalidArgumentException('Model too large.');
        }
        try {
            $m = json_decode($json, false, 8, JSON_THROW_ON_ERROR);
        } catch (JsonException $e) {
            throw new InvalidArgumentException('Invalid NeuroMatch JSON.', 0, $e);
        }
        if (!is_object($m) || ($m->format ?? null) !== 'neuromatch-linear-v1' ||
            !is_array($m->weights ?? null) || count($m->weights) !== 8) {
            throw new InvalidArgumentException('Unknown NeuroMatch format.');
        }
        foreach ([...$m->weights, $m->bias ?? null] as $v) {
            if ((!is_float($v) && !is_int($v)) || !is_finite($v) || abs($v) > 100) {
                throw new InvalidArgumentException('Invalid NeuroMatch parameters.');
            }
        }
        return new self($m->weights, (float) $m->bias);
    }

    /** @return array{score:?float,status:string,evidence:list<float|int>} */
    public function compare(string $left, string $right, ?string $leftSku = null, ?string $rightSku = null, float $threshold = .80): array
    {
        self::validateThreshold($threshold);
        return $this->comparePrepared(self::describe($left, $leftSku ?? ''), self::describe($right, $rightSku ?? ''), $threshold);
    }

    /**
     * Rank each left row against the entire right catalog in input order.
     * This proposes candidates only; it never changes the supplied catalogs.
     *
     * @param list<array{id:string,title:string,sku?:string}> $left
     * @param list<array{id:string,title:string,sku?:string}> $right
     * @return list<array{left_id:string,right_id:?string,score:?float,status:string}>
     */
    public function matchCatalogs(array $left, array $right, float $threshold = .80): array
    {
        self::validateThreshold($threshold);
        $left = self::prepareCatalog($left);
        $right = self::prepareCatalog($right);
        $out = [];
        foreach ($left as [$leftId, $a]) {
            $best = null;
            $rightId = null;
            $runner = 0.0;
            if ($a['name'] !== '') {
                foreach ($right as [$candidateId, $b]) {
                    if ($b['name'] === '') {
                        continue;
                    }
                    $candidate = $this->comparePrepared($a, $b, $threshold);
                    if ($best === null || $candidate['score'] > $best['score']) {
                        $runner = $best['score'] ?? 0.0;
                        $best = $candidate;
                        $rightId = $candidateId;
                    } else {
                        $runner = max($runner, $candidate['score']);
                    }
                }
            }
            $score = $best['score'] ?? null;
            $status = $best['status'] ?? 'review';
            if ($status === 'match' && $score - $runner < .08) {
                $status = 'review';
            }
            $out[] = ['left_id'=>$leftId, 'right_id'=>$rightId, 'score'=>$score, 'status'=>$status];
        }
        return $out;
    }

    private static function prepareCatalog(array $rows): array
    {
        if (!array_is_list($rows) || count($rows) < 1 || count($rows) > 250) {
            throw new InvalidArgumentException('Expected a list of 1–250 products per catalog.');
        }
        $out = $ids = [];
        foreach ($rows as $row) {
            if (!is_array($row) || !is_string($row['id'] ?? null) || $row['id'] === '' ||
                !is_string($row['title'] ?? null) || !is_string($row['sku'] ?? '') || isset($ids[$row['id']])) {
                throw new InvalidArgumentException('Expected unique nonempty string IDs, string titles and optional string SKUs.');
            }
            $ids[$row['id']] = true;
            $out[] = [$row['id'], self::describe($row['title'], $row['sku'] ?? '')];
        }
        return $out;
    }

    private static function validateThreshold(float $threshold): void
    {
        if (!is_finite($threshold) || $threshold < .5 || $threshold > 1) {
            throw new InvalidArgumentException('Expected threshold between 0.5 and 1.');
        }
    }

    /** @return array{score:?float,status:string,evidence:list<float|int>} */
    private function comparePrepared(array $a, array $b, float $threshold): array
    {
        $nc = count(array_intersect_key($a['codes'], $b['codes']));
        $nn = count(array_intersect_key($a['nums'], $b['nums']));
        $nw = count(array_intersect_key($a['words'], $b['words']));
        $ng = count(array_intersect_key($a['grams'], $b['grams']));
        $evidence = [
            $nw / max(1, count($a['words']) + count($b['words']) - $nw),
            2 * $ng / max(1, count($a['grams']) + count($b['grams'])),
            $a['codes'] && $b['codes'] ? $nc / max(count($a['codes']), count($b['codes'])) : 0,
            (int) ($a['codes'] && $b['codes'] && !$nc),
            $a['nums'] && $b['nums'] ? $nn / max(count($a['nums']), count($b['nums'])) : 0,
            (int) ($a['nums'] && $b['nums'] && !$nn),
            (int) ($a['name'] !== '' && $a['name'] === $b['name']),
            (int) ($a['sku'] !== '' && $a['sku'] === $b['sku']),
        ];
        if ($a['name'] === '' || $b['name'] === '') {
            return ['score' => null, 'status' => 'review', 'evidence' => $evidence];
        }
        $z = $this->bias;
        foreach ($evidence as $i => $v) {
            $z += $this->weights[$i] * $v;
        }
        $score = 1 / (1 + exp(-$z));
        return ['score' => $score,
            'status' => $score >= $threshold ? 'match' : ($score <= 1 - $threshold ? 'different' : 'review'),
            'evidence' => $evidence];
    }

    private static function tokens(string $s, int $units): array
    {
        if (strlen($s) > 262_144 || !mb_check_encoding($s, 'UTF-8')) {
            throw new InvalidArgumentException('Expected UTF-8 product text up to 256 KiB.');
        }
        $utf16 = mb_convert_encoding($s, 'UTF-16LE', 'UTF-8');
        if (strlen($utf16) > 2 * $units) {
            $utf16 = substr($utf16, 0, 2 * $units);
            if (ord($utf16[-1]) >= 0xD8 && ord($utf16[-1]) <= 0xDB) {
                $utf16 = substr($utf16, 0, -2);
            }
            $s = mb_convert_encoding($utf16, 'UTF-8', 'UTF-16LE');
        }
        preg_match_all('/[\p{L}\p{N}]+/u', Model::normalizeText($s), $m);
        return array_slice($m[0], 0, 100);
    }

    private static function describe(string $title, string $sku): array
    {
        $tokens = self::tokens($title, 1000);
        $name = implode(' ', $tokens);
        $chars = preg_split('//u', $name, -1, PREG_SPLIT_NO_EMPTY);
        $grams = $codes = $nums = [];
        for ($i = 0, $last = count($chars) - 3; $i <= $last; $i++) {
            $grams[$chars[$i].$chars[$i + 1].$chars[$i + 2]] = true;
        }
        foreach ($tokens as $token) {
            if (preg_match('/^\p{N}+$/uD', $token)) {
                $nums[$token] = true;
            } elseif (preg_match('/\p{L}/u', $token) && preg_match('/\p{N}/u', $token)) {
                $codes[$token] = true;
            }
        }
        return ['name'=>$name, 'words'=>array_fill_keys($tokens,true), 'grams'=>$grams,
            'codes'=>$codes,'nums'=>$nums,'sku'=>implode('',self::tokens($sku,120))];
    }
}
