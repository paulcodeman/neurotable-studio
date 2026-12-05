<?php
declare(strict_types=1);
require __DIR__.'/../php/match/NeuroMatch.php';
try {
    $request = json_decode(stream_get_contents(STDIN), true, 16, JSON_THROW_ON_ERROR);
    $model = \NeuroTable\MatchModel::fromJson($request['model']);
    $result = array_map(static fn ($r) => $model->compare(...$r), $request['pairs'] ?? []);
    if (isset($request['catalogs'])) {
        $result = array_map(static function ($r) use ($model) {
            try {
                return $model->matchCatalogs(...$r);
            } catch (InvalidArgumentException $e) {
                return ['invalid' => $e->getMessage()];
            }
        }, $request['catalogs']);
    }
    echo json_encode($result, JSON_THROW_ON_ERROR), PHP_EOL;
} catch (Throwable $e) {
    fwrite(STDERR,$e->getMessage().PHP_EOL);
    exit(1);
}
