<?php
declare(strict_types=1);

require_once __DIR__.'/../php/NeuroTable.php';

try {
    $request = json_decode(stream_get_contents(STDIN), true, 16, JSON_THROW_ON_ERROR);
    $model = \NeuroTable\Model::fromJson($request['model']);
    $out = array_map(static fn ($text) => $model->classify($text, $request['threshold']), $request['texts']);
    echo json_encode($out, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), PHP_EOL;
} catch (Throwable $e) {
    fwrite(STDERR, $e->getMessage().PHP_EOL);
    exit(1);
}
