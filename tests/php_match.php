<?php
declare(strict_types=1);
require __DIR__.'/../php/match/NeuroMatch.php';
try {
    $request = json_decode(stream_get_contents(STDIN), true, 16, JSON_THROW_ON_ERROR);
    $model = \NeuroTable\MatchModel::fromJson($request['model']);
    echo json_encode(array_map(static fn ($r) => $model->compare(...$r), $request['pairs']), JSON_THROW_ON_ERROR), PHP_EOL;
} catch (Throwable $e) {
    fwrite(STDERR,$e->getMessage().PHP_EOL);
    exit(1);
}
