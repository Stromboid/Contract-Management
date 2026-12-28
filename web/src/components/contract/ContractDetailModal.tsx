import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatMoney, formatDateTime } from '@/utils/money';
import { Button, Descriptions, Empty, Form, Input, Modal, Space, Spin, Table, Tabs, Tag } from 'antd';
import { message } from '@/utils/antdStatic';
import { contractApi } from '@/api/business';
import { Can } from '@/components/Can';
import { DictSelect, DictTag } from '@/components/DictSelect';
import { usePermission } from '@/hooks/usePermission';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { DateField, TextArea } from '@/components/controls';
import { safeHref } from '@/utils/sanitizeHtml';

/**
 * 合同详情弹窗（只读 + 变更记录 + 新增补充协议向导）。
 *
 * 由原 `pages/Contracts.tsx` 的列表弹窗迁入（业务 2026-11-14 合并「合同台账」与「合同台账维护」）。
 * 列表页只管"打开哪一份"，取数与弹窗状态都在这里，避免列表再持有 detail/changes。
 */


export interface ContractDetailModalProps {
  /** 要查看的合同 id；为 null 时弹窗关闭（打开状态由它派生，避免两个状态各说各话） */
  contractId?: string | null;
  onClose: () => void;
  /** 新增补充协议成功后的回调（列表需要重新取数） */
  onChanged?: () => void;
}

export function ContractDetailModal({ contractId, onClose, onChanged }: ContractDetailModalProps) {
  const open = !!contractId;
  const [detail, setDetail] = useState<any>(null);
  const [changes, setChanges] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [supOpen, setSupOpen] = useState(false);
  const [supSaving, setSupSaving] = useState(false);
  const [supForm] = Form.useForm();
  /** 写入口门禁：只读用户与已归档合同不得发起「新增补充协议」（后端仍有 `contract:edit` 403 兜底） */
  const canEdit = usePermission('contract:edit');
  const canWrite = canEdit && !!detail && !detail.archivedAt;

  useEffect(() => {
    // 关详情 / 换合同时，内层的「新增补充协议」弹窗必须一起收起（否则会挂在已清空的上文上）。
    // 表单值不用手动清：补充协议 Modal 带 `destroyOnHidden`，关闭即卸载。
    setSupOpen(false);
    if (!contractId) {
      setDetail(null);
      setChanges([]);
      setError(false);
      setLoading(false);
      return;
    }
    let alive = true;
    setError(false);
    setLoading(true);
    Promise.all([contractApi.detail(contractId), contractApi.changes(contractId)])
      .then(([d, ch]: any[]) => {
        if (!alive) return;
        setDetail(d);
        setChanges(ch || []);
      })
      .catch(() => {
        // 取不到 ≠ 没有：失败要显示失败，不能渲染成「暂无合同数据」
        if (alive) setError(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [contractId]);

  const openSupplement = async () => {
    if (!detail || !canWrite) return;
    const res = await contractApi.nextSupplementCode(detail.id);
    supForm.setFieldsValue({
      code: res.code,
      name: `${res.parentName}补充协议`,
      supplementTypeCode: undefined,
    });
    setSupOpen(true);
  };

  const createSupplement = async () => {
    if (supSaving) return;
    if (!detail) {
      message.warning('合同详情已关闭，请重新打开后再新增补充协议');
      return;
    }
    if (!canWrite) {
      message.warning('合同已归档或无编辑权限，不能新增补充协议');
      return;
    }
    const v = await supForm.validateFields();
    setSupSaving(true);
    try {
      await contractApi.create({
        ...v,
        signDate: v.signDate ? v.signDate.format('YYYY-MM-DD') : null,
        isSupplement: 'Y',
        parentContractId: detail.id,
        typeCode: detail.typeCode,
        supplierId: detail.supplierId,
      });
      message.success('补充协议已创建');
      setSupOpen(false);
      supForm.resetFields();
      const res: any = await contractApi.detail(detail.id);
      setDetail(res);
      onChanged?.();
    } finally {
      setSupSaving(false);
    }
  };

  return (
    <>
      <Modal
        title="合同详情"
        width={920}
        centered
        open={open}
        onCancel={onClose}
        footer={null}
        styles={{ body: { maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' } }}
      >
        {loading ? (
          <Spin />
        ) : detail ? (
          <>
            <Tabs
              items={[
                {
                  key: 'info',
                  label: '合同信息',
                  children: <ContractDetailInfo detail={detail} />,
                },
                {
                  key: 'changes',
                  label: `变更记录（${changes.length}）`,
                  children: (
                    <Table
                      scroll={{ x: 'max-content' }}
                      rowKey="id"
                      size="small"
                      dataSource={changes}
                      pagination={false}
                      columns={[
                        { title: '字段', dataIndex: 'fieldLabel' },
                        { title: '变更前', dataIndex: 'beforeValue' },
                        { title: '变更后', dataIndex: 'afterValue' },
                        // 窄容器收起次要列（见 styles/containers.css §2）
                        { title: '操作人', dataIndex: 'operator', className: 'col-secondary' },
                        { title: '时间', dataIndex: 'createdAt', className: 'col-secondary', render: (v) => formatDateTime(v) },
                      ]}
                    />
                  ),
                },
              ]}
            />
            {detail.isSupplement !== 'Y' && (
              <div style={{ marginTop: 16 }}>
                <Space wrap>
                  {detail.supplements?.map((s: any) => (
                    <Tag key={s.id} color="blue">{s.code}</Tag>
                  ))}
                </Space>
                <Can code="contract:edit">
                  <Button
                    type="primary"
                    size="small"
                    style={{ marginLeft: 8 }}
                    disabled={!!detail.archivedAt}
                    title={detail.archivedAt ? '合同已归档，不能新增补充协议' : undefined}
                    onClick={openSupplement}
                  >
                    新增补充协议
                  </Button>
                </Can>
              </div>
            )}
          </>
        ) : (
          <Empty description={error ? '合同详情加载失败，请稍后重试' : '暂无合同数据'} />
        )}
      </Modal>

      {/* 新增补充协议：详情弹窗内发起的向导型动作（创建草稿），保留弹窗形态（业务 2026-10-17） */}
      <Modal
        title="新增补充协议"
        open={supOpen}
        onOk={createSupplement}
        confirmLoading={supSaving}
        onCancel={() => setSupOpen(false)}
        destroyOnHidden
      >
        <Form form={supForm} layout="vertical">
          <Form.Item name="code" label="补充协议编号（自动生成，可微调）" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label="协议名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="supplementTypeCode" label="补充协议类型" rules={[{ required: true, message: '请选择补充协议类型' }]}>
            <DictSelect typeCode="supplement_agreement_type" />
          </Form.Item>
          <Form.Item name="signDate" label="签订日期"><DateField format="YYYY-MM-DD" style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="remark" label="备注"><TextArea rows={2} style={{ width: '100%' }} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

/** 合同详情弹窗正文：列数按弹窗容器宽度降级（DESIGN.md §10.2） */
function ContractDetailInfo({ detail }: { detail: any }) {
  const { ref, size } = useContainerWidth<HTMLDivElement>();
  const navigate = useNavigate();
  const settleAmt = Number(detail.approvedSettleAmount ?? detail.settleAmount ?? 0);
  const paidAmt = Number(detail.paidAmount ?? 0);
  const contractAmt = Number(detail.amount ?? 0);
  const unpaidPayable = Math.max(0, settleAmt - paidAmt);
  const owe100 = Math.max(0, contractAmt - paidAmt);
  return (
    <div ref={ref} className="cq">
      <Descriptions column={size.isNarrow ? 1 : 2} size="small" bordered>
        <Descriptions.Item label="合同编号">{detail.code}</Descriptions.Item>
        <Descriptions.Item label="财务一体化编号">{detail.financeCode || '-'}</Descriptions.Item>
        <Descriptions.Item label="合同名称">{detail.name}</Descriptions.Item>
        <Descriptions.Item label="采购来源">{detail.procurementSource || '-'}</Descriptions.Item>
        <Descriptions.Item label="合同类型"><DictTag typeCode="contract_type" value={detail.typeCode} /></Descriptions.Item>
        <Descriptions.Item label="合同子类型"><DictTag typeCode="contract_sub_type" value={detail.subTypeCode} /></Descriptions.Item>
        <Descriptions.Item label="是否厂家直采">{detail.isDirectFactory ? '是' : '否'}</Descriptions.Item>
        <Descriptions.Item label="分供方类别">{detail.supplierCategory || '-'}</Descriptions.Item>
        {detail.codeAbbrUsed && <Descriptions.Item label="编号项目简称">{detail.codeAbbrUsed}</Descriptions.Item>}
        {detail.parentContractId && (
          <Descriptions.Item label="父合同" span={size.isNarrow ? 1 : 2}>
            {detail.parentContract ? `${detail.parentContract.code} ${detail.parentContract.name}` : '-'}
          </Descriptions.Item>
        )}
        <Descriptions.Item label="供应商">{detail.supplier?.name || '-'}</Descriptions.Item>
        <Descriptions.Item label="法人">{detail.supplier?.legalPerson || '-'}</Descriptions.Item>
        <Descriptions.Item label="授权人">{detail.supplier?.contractAuthPerson || '-'}</Descriptions.Item>
        <Descriptions.Item label="联系人">{detail.supplier?.contactName || '-'}</Descriptions.Item>
        <Descriptions.Item label="联系人电话">{detail.supplier?.contactPhone || '-'}</Descriptions.Item>
        <Descriptions.Item label="合同额">{formatMoney(detail.amount)}</Descriptions.Item>
        <Descriptions.Item label="审定结算 / 应付款">{formatMoney(settleAmt)}</Descriptions.Item>
        <Descriptions.Item label="累计实付">{formatMoney(paidAmt)}</Descriptions.Item>
        <Descriptions.Item label="应付未付">{formatMoney(unpaidPayable)}</Descriptions.Item>
        <Descriptions.Item label="100% 欠款 / 审减额">{formatMoney(owe100)} / {formatMoney(detail.deductAuditAmount ?? 0)}</Descriptions.Item>
        <Descriptions.Item label="税率">{detail.taxRatePct != null ? `${Number(detail.taxRatePct).toFixed(2)}%` : '-'}</Descriptions.Item>
        <Descriptions.Item label="签订日期">{detail.signDate ? String(detail.signDate).slice(0, 10) : '-'}</Descriptions.Item>
        <Descriptions.Item label="执行情况"><DictTag typeCode="contract_execution_status" value={detail.execStatus} /></Descriptions.Item>
        <Descriptions.Item label="投诉情况">{detail.complaint || '无投诉记录'}</Descriptions.Item>
        <Descriptions.Item label="约定付款方式" span={size.isNarrow ? 1 : 2}>{detail.paymentTerms || '-'}</Descriptions.Item>
        <Descriptions.Item label="关键时间节点（招标/进场/签订/交底/完工）" span={size.isNarrow ? 1 : 2}>
          {[detail.bidDate, detail.entryDate, detail.signDate, detail.discloseDate, detail.finishDate].map((d) => (d ? String(d).slice(0, 10) : '-')).join(' / ')}
        </Descriptions.Item>
        <Descriptions.Item label="关联财务台账穿透" span={size.isNarrow ? 1 : 2}>
          <Space wrap size={8}>
            <Button size="small" onClick={() => navigate(`/finance/invoice?contractCode=${detail.code}`)}>发票登记 →</Button>
            <Button size="small" onClick={() => navigate(`/finance/factoring?contractCode=${detail.code}`)}>保理费用 →</Button>
            <Button size="small" onClick={() => navigate(`/finance/overdue?contractCode=${detail.code}`)}>逾期计算 →</Button>
            <Button size="small" onClick={() => navigate(`/repayment?contractCode=${detail.code}`)}>还款协议 →</Button>
          </Space>
        </Descriptions.Item>
        <Descriptions.Item label="备注" span={size.isNarrow ? 1 : 2}>{detail.remark || '-'}</Descriptions.Item>
        {detail.attachments?.length ? (
          <Descriptions.Item label="附件" span={size.isNarrow ? 1 : 2}>
            {detail.attachments.map((a: any) => {
              const href = safeHref(a.url);
              return (
                <Tag key={a.id}>
                  {href ? <a href={href} target="_blank" rel="noreferrer">{a.fileName}</a> : a.fileName}
                </Tag>
              );
            })}
          </Descriptions.Item>
        ) : null}
      </Descriptions>
    </div>
  );
}