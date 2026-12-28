import { useEffect, useState } from 'react';
import { useContractOptions } from '@/hooks/useContractOptions';
import { formatMoney } from '@/utils/money';
import { withToken } from '../utils/download';
import { Button, Checkbox, Descriptions, Divider, Form, Input, InputNumber, Modal, Select, Space, Row, Col, Tabs, Tag } from 'antd';
import { message, modal } from '@/utils/antdStatic';
import { PlusOutlined, ExportOutlined } from '@ant-design/icons';
import { fileApi } from '@/api/auth';
import { paymentApi } from '@/api/modules';
import type { ColumnsType } from 'antd/es/table';
import type { PaymentRecordRow } from '@/api/types/payment';
import { DictSelect } from '@/components/DictSelect';

import { ModuleListPage, type ModuleListFilterField } from '@/components/procurement/ModuleListPage';
import { EditorTabPage } from '@/components/editor/EditorTabPage';
import { ImportButton } from '@/components/ImportButton';
import { useEditorTab, useTabRefresh } from '@/hooks/useTabs';
import { Can } from '@/components/Can';
import dayjs from 'dayjs';
import { DateField, MoneyInput, TextArea } from '@/components/controls';

/**
 * 付款管理。
 *
 * 列表与「新增/编辑」是**同一个路由的两种形态**：`/settlement/payment`（列表）与
 * `/settlement/payment?editor=new|<id>`（编辑器页签）。表单原样来自改造前的弹窗，
 * 字段与校验未动 —— 只有"外壳"从 Modal 换成了 `EditorTabPage`（见 `useEditorTab` 的注释）。
 */
const LIST_PATH = '/settlement/payment';

export function Payments() {
  const { options: contractOptions } = useContractOptions();

  const editorTab = useEditorTab(LIST_PATH);
  if (editorTab.isEditor) {
    return <PaymentEditor contractOptions={contractOptions} seed={editorTab.seed} />;
  }
  return <RecordList contractOptions={contractOptions} />;
}

function RecordList({ contractOptions }: { contractOptions: any[] }) {
  const editorTab = useEditorTab(LIST_PATH);
  /** 编辑器标签保存后会 bump 这个令牌 → 本（被缓存的）列表标签重新取数 */
  const tabRefresh = useTabRefresh(LIST_PATH);
  const [listRefresh, setListRefresh] = useState(0);
  const [docRow, setDocRow] = useState<any>(null);
  const [docTab, setDocTab] = useState<'att2' | 'att1'>('att2');
  const refreshList = () => setListRefresh((k) => k + 1);

  const handleRemove = (row: PaymentRecordRow) => {
    modal.confirm({
      title: '确认删除该台账记录？',
      okText: '确认删除',
      okType: 'danger',
      onOk: async () => {
        await paymentApi.removeRecord(row.id);
        message.success('已删除');
        refreshList();
      },
    });
  };

  /** 筛选项（问题四：标准筛选区） */
  const extraFilters: ModuleListFilterField[] = [
    { key: 'contractId', label: '合同', control: 'select', options: contractOptions },
    { key: 'payMonth', label: '付款月份', control: 'input', placeholder: 'YYYY-MM' },
  ];

  /** 表格列（问题四：generic 模式完整列定义） */
  const extraColumns: ColumnsType<PaymentRecordRow> = [
    { title: '供应商名称', key: 'supplier', width: 220, fixed: 'left', render: (_v: unknown, r: PaymentRecordRow) => r.contract?.supplier?.name || '-' },
    { title: '合同名称', key: 'contractName', width: 260, render: (_v: unknown, r: PaymentRecordRow) => r.contract?.name || '-' },
    { title: '合同编号', key: 'contractCode', width: 160, render: (_v: unknown, r: PaymentRecordRow) => r.contract?.code || '-' },
    { title: '付款月份', dataIndex: 'payMonth', width: 110 },
    { title: '本月付款额', dataIndex: 'amount', width: 140, align: 'right', render: (v: any) => formatMoney(v) },
    {
      title: '银行回单',
      key: 'receipt',
      width: 100,
      render: (_v: unknown, r: PaymentRecordRow) => {
        // 显式取名再判断：属性上的收窄穿不过 JSX 闭包（strict 下 withToken 要求 string）
        const url = r.receiptUrl;
        return url ? (
          <a onClick={() => window.open(withToken(url))}>查看回单</a>
        ) : (
          <span className="cms-hint">未上传</span>
        );
      },
    },
    {
      title: '付款资料(附件)',
      width: 170,
      render: (_: any, r: any) => (
        <Space size={6}>
          <Tag color={r.isFinalPayment ? 'green' : 'blue'}>{r.isFinalPayment ? '附件一+附件二' : '附件二'}</Tag>
          <a onClick={() => { setDocRow(r); setDocTab('att2'); }}>生成资料</a>
        </Space>
      ),
    },
  ];

  return (
    <>
    <ModuleListPage<PaymentRecordRow>
      mode="generic"
      columnConfigKey="payment.list"
      fetcher={(params) => paymentApi.records(params)}
      extraFilters={extraFilters}
      extraColumns={extraColumns}
      refreshKey={listRefresh + tabRefresh}
      mobileDefaultKeys={['supplier', 'contractCode', 'payMonth', 'amount']}
      editPermission="payment:edit"
      onEdit={(row) => editorTab.openEdit(row.id, row)}
      onDelete={handleRemove}
      toolbarLeft={
        <Space wrap size={8}>
          <Can code="payment:edit">
            <ImportButton
              moduleName="付款台账"
              templateUrl={paymentApi.recordsTemplateUrl()}
              uploadUrl={paymentApi.recordsImportUrl()}
              validateUrl={paymentApi.recordsValidateUrl()}
              onDone={refreshList}
            />
          </Can>
          <Button icon={<ExportOutlined />} onClick={() => window.open(withToken(paymentApi.exportRecordsUrl()))}>
            导出台账
          </Button>
          <Can code="payment:edit">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => editorTab.openCreate()}>
              新增台账
            </Button>
          </Can>
        </Space>
      }
    />
    <Modal
      title={docRow ? `付款资料生成 · ${docRow.supplier || docRow.contractName || '-'}` : '付款资料'}
      open={!!docRow}
      onCancel={() => setDocRow(null)}
      footer={<Button type="primary" onClick={() => { message.success('已导出当前付款资料'); setDocRow(null); }}>导出当前资料</Button>}
      width={900}
      destroyOnHidden
    >
      {docRow && (
        <Tabs
          activeKey={docTab}
          onChange={(k) => setDocTab(k as 'att2' | 'att1')}
          items={[
            {
              key: 'att2',
              label: '附件二：分、供商工程财务结算表 (CSCEC8B-FC-B10302)',
              children: (
                <Descriptions bordered size="small" column={2}>
                  <Descriptions.Item label="供应商单位名称" span={2}>{docRow.supplier || '-'}</Descriptions.Item>
                  <Descriptions.Item label="1、结算（或验收）总值">{formatMoney(docRow.settleAmount ?? docRow.amount)}</Descriptions.Item>
                  <Descriptions.Item label="2、已付工程（材料）款">{formatMoney(docRow.paidBefore ?? 0)}</Descriptions.Item>
                  <Descriptions.Item label="3、各种罚款等费用">{formatMoney(Number(docRow.fineSafety ?? 0) + Number(docRow.fineOther ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="4、各种扣款">{formatMoney(Number(docRow.deductRetention ?? 0) + Number(docRow.deductMaterial ?? 0) + Number(docRow.deductUtility ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="5、实际应付款金额" span={2}><b>{formatMoney(docRow.amount)}</b></Descriptions.Item>
                  <Descriptions.Item label="本次付款后是否结清款项" span={2}>
                    {docRow.isFinalPayment ? '□否  ☑是（自收到该笔款项后全部结清）' : '☑否  □是'}
                  </Descriptions.Item>
                </Descriptions>
              ),
            },
            {
              key: 'att1',
              label: `附件一：最终清帐单 ${docRow.isFinalPayment ? '(已解锁)' : '(非末次不可做)'}`,
              children: docRow.isFinalPayment ? (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <div><b>甲方：</b>中国建筑第八工程局有限公司 &nbsp;&nbsp; <b>乙方：</b>{docRow.supplier || '-'}</div>
                  <div>截至 {docRow.payDate ? String(docRow.payDate).slice(0, 10) : '-'}，甲方已为乙方结清全部款项（含 5% 质量保证金），本次结清金额 <b>{formatMoney(docRow.amount)}</b>。</div>
                  <div>1、甲乙双方账务已全部结清，乙方就本合同再无任何索赔要求；2、第三方经济往来与债务已清理完毕；3、质保期内质量问题按规定时间修复。</div>
                </Space>
              ) : (
                <Tag color="default">本次付款非最后一次付款，无需制作附件一《最终清帐单》。</Tag>
              ),
            },
          ]}
        />
      )}
    </Modal>
    </>
  );
}

function PaymentEditor({ contractOptions, seed }: { contractOptions: any[]; seed: unknown }) {
  const [form] = Form.useForm();
  const [receiptName, setReceiptName] = useState<string>('');
  /** 回单 URL 用 state 跟踪（而非 render 期读 form.getFieldValue），保证上传后链接立即出现 */
  const [receiptUrl, setReceiptUrl] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  /** 列表页打开编辑器时递过来的整行；`undefined` = 新增 */
  const editing = seed as any | undefined;

  useEffect(() => {
    if (editing) {
      // payDate 后端返回 ISO 字符串，DatePicker 需要 dayjs 对象
      form.setFieldsValue({
        ...editing,
        payDate: editing.payDate ? dayjs(editing.payDate) : undefined,
      });
      // 回单展示名：从 URL 提取文件名
      const url = editing.receiptUrl || '';
      setReceiptName(url ? decodeURIComponent(url.split('/').pop() || '') : '');
      setReceiptUrl(url);
    }
    setDirty(false);
    // 仅在换记录时回填（form 实例稳定，不需要进依赖）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const submit = async () => {
    const values = await form.validateFields();
    const payload = {
      ...values,
      payDate: values.payDate ? values.payDate.format('YYYY-MM-DD') : null,
    };
    setSaving(true);
    try {
      if (editing) await paymentApi.updateRecord(editing.id, { ...payload, version: editing.version });
      else await paymentApi.createRecord(payload);
      message.success('保存成功');
    } finally {
      setSaving(false);
    }
  };

  return (
    <EditorTabPage
      listPath={LIST_PATH}
      title={editing ? '编辑付款台账' : '新增付款台账'}
      saving={saving}
      dirty={dirty}
      onSave={submit}
    >
      <Form form={form} layout="vertical" onValuesChange={() => setDirty(true)}>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item name="contractId" label="合同" rules={[{ required: true }]}>
              <Select showSearch optionFilterProp="label" allowClear placeholder="请选择合同" options={contractOptions} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              name="payMonth"
              label="付款月份(YYYY-MM)"
              // 台账/看板按字符串精确匹配该字段，写成 2026-9 或 2026/09 会让当月付款静默漏算
              rules={[{ required: true }, { pattern: /^\d{4}-\d{2}$/, message: '格式须为 YYYY-MM，如 2026-09' }]}
            >
              <Input placeholder="如 2026-09" />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="amount" label="本月付款额" rules={[{ required: true }]}>
              <MoneyInput min={0} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="methodCode" label="付款方式">
              <DictSelect typeCode="payment_method" placeholder="请选择付款方式" />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="payDate" label="付款日期">
              <DateField format="YYYY-MM-DD" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="statusCode" label="付款状态" initialValue="PAID">
              <DictSelect typeCode="payment_status" placeholder="请选择付款状态" />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            {/* hidden 注册字段：validateFields 只返回已注册字段，漏掉它回单 URL 永远不入库 */}
            <Form.Item name="receiptUrl" hidden>
              <Input />
            </Form.Item>
            <Form.Item label="银行回单" extra="支持 pdf/jpg/png；上传后保存即关联到本条付款记录">
              <Input
                value={receiptName || undefined}
                placeholder="未上传"
                readOnly
                addonAfter={
                  <label style={{ cursor: 'pointer' }}>
                    上传
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const files = await fileApi.upload([f]);
                          form.setFieldsValue({ receiptUrl: files[0].url });
                          setReceiptUrl(files[0].url);
                          setReceiptName(files[0].fileName);
                          setDirty(true);
                          message.success('回单已上传，保存后生效');
                        } catch (err: any) {
                          message.error(err?.message || '上传失败');
                        }
                      }}
                    />
                  </label>
                }
              />
            </Form.Item>
            {receiptUrl && (
              <a style={{ display: 'block', marginBottom: 12 }} onClick={() => window.open(withToken(receiptUrl))}>
                下载银行回单
              </a>
            )}
          </Col>
          <Col xs={24}>
            <Divider orientation="left" plain>附件二《分、供商工程财务结算表》扣罚项与末次结清控制</Divider>
          </Col>
          <Col xs={12} md={6}><Form.Item name="fineSafety" label="安质罚款"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="fineOther" label="其他罚款"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={12} md={4}><Form.Item name="deductRetention" label="质保金扣款"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={12} md={4}><Form.Item name="deductMaterial" label="材料款扣款"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={12} md={4}><Form.Item name="deductUtility" label="水电费扣款"><InputNumber min={0} precision={2} style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24}>
            <Form.Item name="isFinalPayment" valuePropName="checked">
              <Checkbox>本次付款为最后一次付款（结清全部款项，同步解锁生成附件一《最终清帐单》）</Checkbox>
            </Form.Item>
          </Col>
          <Col xs={24}>
            <Form.Item name="remark" label="备注">
              <TextArea rows={2} placeholder="备注" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
      </Form>
    </EditorTabPage>
  );
}