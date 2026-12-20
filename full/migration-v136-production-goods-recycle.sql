-- v136：粮食回收新增“生产制品”需求类型，每行像指定作物一样选择具体作坊最终产物。
ALTER TABLE farm_shop_costs ADD COLUMN product_key TEXT NOT NULL DEFAULT '';
