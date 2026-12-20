结论：外观与示例守住RDL边界，导出(collection-export.mjs:24)兼容collectionLook。最关键3项问题：

1. 示例不入ui.draft，重绘即丢（确定；提交待补证）
依据：input遇exampleEvent不写ui.draft；preserveForm(197-205行)只存草稿。
反例：0行填示例后只改一栏，再切语言或进出「批量添加」，未改示例与「清除示例」全失。
推测/待补证：缺submit，需核提交读DOM或ui.draft，及busy/报错重绘是否清示例。

2. 旧项目正则强转多行框，断提交与粘贴（确定；样式待补证）
依据：collectionLook对旧项目按步骤/做法/notes归入longText，改.cp-multiline并拦截paste。
反例：含notes/步骤旧表按Enter变换行不提交，贴多行表不唤起「批量添加」；旧表静默切journal/catalog。
推测/待补证：单字段长文本(primary跳过.cp-readable)缺CSS，换行与编辑态排版待核。

3. 空态藏top/lookup漏判ui.selected（确定；装配待补证）
依据：results()设top.hidden漏判ui.selected与非board态，CSS 199行display:none。
反例：filterBy选分类后删光记录，筛选残留致新添他类被隐形过滤；0行搜索/筛选不可见，无法先「选择元素」或切看板。
推测/待补证：缺top装配与删行代码，需核choices/切看板是否在top及删空是否清筛选。
