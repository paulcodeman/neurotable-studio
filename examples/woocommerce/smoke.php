<?php
// This smoke test creates products. Run it only in a fresh disposable Playground.
if (!defined('NEURO_DISPOSABLE_STORE') || NEURO_DISPOSABLE_STORE !== true) {
  throw new RuntimeException('Run this test only in a disposable store.');
}
require_once '/wordpress/wp-load.php';
require_once WC_ABSPATH . 'includes/import/class-wc-product-csv-importer.php';
function ensure($ok, $why) { if (!$ok) throw new RuntimeException($why); }
$admins=get_users(['role'=>'administrator','number'=>1,'fields'=>'ID']);
ensure(count($admins)===1,'Test administrator not found');
wp_set_current_user($admins[0]);
ensure(current_user_can('manage_product_terms'),'Importer requires category permissions');
ensure(!(new WC_Product_Query(['limit'=>1,'return'=>'ids']))->get_products(),'Store is not empty');
function term($name,$slug,$parent=0) {
  $row=wp_insert_term($name,'product_cat',compact('slug','parent'));
  ensure(!is_wp_error($row), is_wp_error($row)?$row->get_error_message():$name);
  return (int)$row['term_id'];
}
function state($ids) {
  $s=[];
  foreach ($ids as $id) {
    $p=new WC_Product_Simple($id);
    $cats=$p->get_category_ids(); sort($cats);
    $s[$id]=[$p->get_name(),$p->get_sku(),$cats,$p->get_regular_price()];
  }
  return $s;
}
function patch($path,$id,$categories) {
  $f=fopen($path,'w');
  fputcsv($f,['ID','Categories'],',','"','');
  fputcsv($f,[$id,$categories],',','"','');
  fclose($f);
  $termsBefore=wp_count_terms(['taxonomy'=>'product_cat','hide_empty'=>false]);
  $i=new WC_Product_CSV_Importer($path,[
    'mapping'=>['ID'=>'id','Categories'=>'category_ids'],
    'parse'=>true,'update_existing'=>true,'prevent_timeouts'=>false,'character_encoding'=>'UTF-8',
  ]);
  $r=$i->import();
  ensure(count($r['updated'])===1 && !$r['failed'] && !$r['skipped'] && !$r['imported'], 'Unexpected import: '.wp_json_encode($r));
  ensure($termsBefore===wp_count_terms(['taxonomy'=>'product_cat','hide_empty'=>false]), 'Unexpected taxonomy creation');
}
$parent=term('Электроника','electro');
$new=term('Чехлы','cases',$parent);
$old=term('Архив','archive');
$keep=term('Распродажа','sale');
$other=term('Вне каталога','outside');
$ids=[];
foreach ([
 ['Чехол для iPhone 15','00017',[$old,$keep]],
 ['Пылесос','00123',[$other]],
 ['Ноутбук Apple MacBook Air 13 256 ГБ','00009',[$other]],
] as [$name,$sku,$cats]) {
  $p=new WC_Product_Simple();
  $p->set_name($name);$p->set_sku($sku);$p->set_regular_price('99.00');$p->set_category_ids($cats);$p->set_status('publish');
  $ids[]=$p->save();
}
$before=state($ids);
$path='/tmp/approved.csv';
patch($path,$ids[0],'Электроника > Чехлы, Распродажа');
$after=state($ids);
$want=$before;
$want[$ids[0]][2]=[$new,$keep]; sort($want[$ids[0]][2]);
ensure($before!==$after && $want===$after,'Wrong changes: '.wp_json_encode([$want,$after]));
patch($path,$ids[0],'Архив, Распродажа');
ensure($before===state($ids),'Rollback did not restore original state');
// The blank-field control is destructive only inside this empty test store.
patch($path,$ids[0],'');
$blank=state($ids);
ensure($blank[$ids[0]][2]!==$before[$ids[0]][2],'Blank category unexpectedly preserved original assignments');
ensure($blank[$ids[1]]===$before[$ids[1]] && $blank[$ids[2]]===$before[$ids[2]],'Blank control changed omitted rows');
patch($path,$ids[0],'Архив, Распродажа');
ensure($before===state($ids),'Second rollback failed');
file_put_contents('/fixtures/result.txt', 'WooCommerce '.WC_VERSION.' / WordPress '.get_bloginfo('version').' / PHP '.PHP_VERSION.": one approved row updated, two untouched, SKUs and prices unchanged, taxonomy count unchanged, rollback succeeded, a blank mapped cell changed assignments.\n");
