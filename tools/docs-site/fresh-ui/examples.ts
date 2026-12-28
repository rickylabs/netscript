import type { PropDoc } from './catalog.ts';

/** A menu with every kind of row, for the bar and for the right click. */
const ORDER_MENU =
  '[{id:"order",kind:"label",label:"Order 1042"},{id:"edit",label:"Edit order",shortcut:"E",onSelect:()=>report("Order opened")},{id:"mine",kind:"checkbox",label:"Assign to me",checked:mine,onCheckedChange:setMine},{id:"send",kind:"submenu",label:"Send to",items:["Warehouse","Carrier","Accounting"].map((label)=>({id:label,label,onSelect:()=>report("Order sent: "+label)}))},{id:"status",kind:"submenu",label:"Status",items:["Paid","Packed","Shipped"].map((label)=>({id:label,kind:"radio",label,checked:label===status,onCheckedChange:()=>setStatus(label)}))},{id:"line",kind:"separator"},{id:"cancel",label:"Cancel order",shortcut:"X",intent:"destructive",onSelect:()=>report("Order canceled")}]';

/** Rich examples are JSX expressions; C is replaced by the actual registry export at build time. */
const RICH_EXAMPLES: Readonly<Record<string, string>> = {
  'alert-dialog':
    '<C triggerLabel="Review deletion" title="Delete order?" description="This action cannot be undone." actionLabel="Delete order" onAction={()=>report("Order deleted")} />',
  'button-group': '<C><Button>Save</Button><Button variant="outline">Cancel</Button></C>',
  'radio-group':
    '<C name="shipping" legend="Shipping method" options={[{value:"standard",label:"Standard"},{value:"express",label:"Express"}]} />',
  'input-group':
    '<C addon="Order" control={<Input aria-label="Order reference" placeholder="SO–10480" />} />',
  'input-otp': '<C label="Verification code" />',
  'slider': '<C label="Discount" />',
  'calendar': '<C aria-label="Delivery date" defaultMonth="2026-11-01" />',
  'date-picker': '<C label="Delivery date" defaultMonth="2026-11-01" />',
  'secret-field':
    '<C name="webhook_secret" label="Webhook signing secret" hasValue helpText="Stored value is never shown; replace or clear explicitly." />',
  'key-value-editor':
    '<C name="headers" label="Request headers" defaultRows={[{id:"h1",key:"Accept",value:"application/json"},{id:"h2",key:"Authorization",secret:true,hasValue:true}]} />',
  'chips-input':
    '<C name="recipients" label="Alert recipients" defaultValue={["ops@example.com","oncall@example.com"]} suggestions={["ops@example.com","oncall@example.com","security@example.com"]} />',
  'location-marker': '<span>Current section <C /></span>',
  'navigation-menu':
    '<C label="Order navigation" items={[{id:"orders",label:"Orders",href:"#orders"}]} />',
  'stepper':
    '<C steps={[{id:"details",title:"Order details",status:"current"},{id:"confirm",title:"Confirm order",status:"upcoming"}]} />',
  'menubar': `<C label="Orders" menus={[{id:"order",label:"Order 1042",items:${ORDER_MENU}}]} />`,
  'link-preview':
    '<><C /><p data-link-preview>A <a href="/web-layer/route/">route contract</a> keeps the parameters and the search values of a page in one place. <a href="/web-layer/form/#csrf">The token of a form</a> stops forged requests, and <a href="/web-layer/partials/">a partial</a> loads one region again without the rest of the page.</p></>',
  'hover-card':
    '<C triggerLabel="Maya Rossi" title="Maya Rossi" description="Customer since 2024" />',
  'context-menu':
    `<C label="Order 1042" items={${ORDER_MENU}}>Right click or press and hold for the menu of order 1042</C>`,
  'item': '<C title="Order SO–10480">Ready for fulfillment</C>',
  'kbd': '<C>Ctrl+K</C>',
  'collapsible': '<C label="Order details">Ready for fulfillment</C>',
  'carousel':
    '<C label="Order attachments" slides={[{label:"Invoice",content:<p>Invoice</p>},{label:"Packing slip",content:<p>Packing slip</p>}]} />',
  'toggle': '<C aria-label="Pin order">Pin order</C>',
  'toggle-group':
    '<C label="Order view" items={[{value:"list",label:"List"},{value:"grid",label:"Grid"}]} />',

  button:
    '<div class="demo-row"><C onClick={() => report("Changes saved")}>Save changes</C><C variant="outline">Cancel</C><C disabled>Disabled</C></div>',
  'icon-button': '<C icon="+" label="Create order" onClick={() => report("Order created")} />',
  input: '<C aria-label="Customer email" placeholder="maya@example.com" />',
  textarea: '<C aria-label="Internal note" placeholder="Visible to your team" rows={3} />',
  checkbox: '<C description="Includes a tracking link">Email the customer</C>',
  switch: '<C description="Priority orders appear first">Mark as priority</C>',
  label: '<div><C htmlFor="demo-label">Order name</C><input id="demo-label" /></div>',
  select:
    '<C aria-label="Shipping method" options={[{value:"standard",label:"Standard · 3–5 business days"},{value:"express",label:"Express · 1–2 business days"}]} />',
  'form-field':
    '<C name="email" label="Customer email" helpText="We will send tracking updates"><Input id="email" name="email" type="email" /></C>',
  card:
    '<C><C.Header><C.Title>Order SO–10480</C.Title><C.Description>Review fulfillment details</C.Description></C.Header><C.Body><Input aria-label="Tracking number" placeholder="Tracking number" /></C.Body><C.Footer><Button onClick={() => report("Order saved")}>Save changes</Button></C.Footer></C>',
  panel:
    '<C><C.Header><C.Title>Recent activity</C.Title></C.Header><C.Body>Your order has shipped.</C.Body></C>',
  badge:
    '<div class="demo-row"><C variant="success">Paid</C><C variant="warning">Awaiting payment</C><C variant="muted">Refunded</C></div>',
  avatar: '<C name="Maya Rossi" />',
  'citation-chip':
    '<C index={1} source="Order policy" onClick={()=>report("Order policy selected")} />',
  'code-block':
    '<C code={"const order = await orders.get(id);"} lang="typescript" filename="order.ts" />',
  'model-selector':
    '<C value={value} models={[{id:"standard",label:"Standard"},{id:"fast",label:"Fast"}]} onChange={setValue} />',
  'tool-call-card':
    '<C name="orders.lookup" status="done" args={JSON.stringify({id:"SO–10480"})} result="Order shipped" />',
  'prompt-input': '<C placeholder="Ask about an order…" onSubmit={(text) => report(text)} />',
  message:
    '<C message={{role:"assistant",author:{name:"Order assistant"},body:"Your order **SO–10480** has shipped."}} />',
  markdown: '<C>{"## Order updates\\n\\nYour order is **on its way**."}</C>',
  'command-palette':
    '<div><Button onClick={() => setOpen(true)}>Open commands</Button><C open={open} onOpenChange={setOpen} groups={[{id:"orders",label:"Orders",items:[{id:"create",label:"Create order",onSelect:()=>report("Order created")}]}]} /></div>',
  search:
    '<C aria-label="Search orders" placeholder="Search orders…" onOpen={()=>report("Search opened")} />',
  dropzone: '<C onFiles={(files) => report(`${files.length} files selected`)} />',
  separator: '<div>Order details<C />Fulfillment</div>',
  alert: '<C variant="warning" title="Awaiting payment">Three orders need your attention.</C>',
  'inline-notice': '<C title="Saved">Changes apply to this order.</C>',
  spinner: '<C label="Loading orders" />',
  progress: '<C value={64} label="Upload progress" />',
  skeleton: '<C variant="table" rows={3} columns={3} />',
  breadcrumb: '<C items={[{label:"Commerce",href:"#"},{label:"Orders"}]} />',
  'sidebar-shell':
    '<C brand="Acme" pathname="/orders" navigation={[{items:[{label:"Orders",href:"/orders"}]}]}>Order workspace</C>',
  'page-header':
    '<C><C.Main><C.Intro><h2>Orders</h2><p>Fulfillment across every channel.</p></C.Intro></C.Main><C.Actions><Button>Create order</Button></C.Actions></C>',
  'filter-form':
    '<C><C.Body><Input aria-label="Filter orders" placeholder="Order or customer" /></C.Body><C.Actions><Button type="submit">Filter</Button></C.Actions></C>',
  'action-bar':
    '<C label="Selected orders" variant="inline" count="3 selected" onClose={()=>report("Selection cleared")}><Button variant="ghost">Export</Button><Button variant="ghost">Archive</Button></C>',
  'product-card':
    '<C href="#halo" name="Halo pendant light" price="$229.00" detail="30 cm, 45 cm" />',
  price: '<C amount={22900} currency="USD" locale="en-US" from />',
  quantity:
    '<C label="Halo pendant light" value={2} max={9} onValueChange={(value)=>report(`${value} lights`)} />',
  facts:
    '<C><C.Row label="Subtotal">$39.00</C.Row><C.Row label="Shipping">Free</C.Row><C.Row label="Total" strong>$39.00</C.Row></C>',
  'stats-grid':
    '<C><C.Card label="Orders" value="3,182" detail="Past 30 days" /><C.Card label="Refund rate" value="1.8%" /></C>',
  'detail-layout':
    '<C><C.Main><h2>Order details</h2><Input aria-label="Order name" /></C.Main><C.Aside>Recent activity</C.Aside></C>',
  'data-table':
    '<C><C.Header>Orders</C.Header><C.Body><C.Row cols="2fr 1fr"><span>SO–10480 · Aiko Tanaka</span><Badge variant="success">Paid</Badge></C.Row></C.Body><C.Footer>1 order</C.Footer></C>',
  'responsive-table':
    '<C caption="Orders" rows={[{id:"SO–10480",customer:"Aiko Tanaka"}]} getRowKey={(row)=>row.id} columns={[{key:"id",label:"Order",priority:"primary",cell:(row)=>row.id},{key:"customer",label:"Customer",cell:(row)=>row.customer}]} />',
  pagination:
    '<C><C.Meta>Showing 1–6 of 3,182 orders</C.Meta><C.Actions><Button variant="outline" onClick={()=>report("Previous page")}>Previous</Button><Button variant="outline" onClick={()=>report("Next page")}>Next</Button></C.Actions></C>',
  'empty-state': '<C heading="No orders yet">Create your first order to get started.</C>',
  'section-divider': '<C label="Fulfillment" />',
  'theme-toggle': '<C />',
  'sidebar-toggle':
    '<div><C /><aside data-sidebar>Orders navigation</aside><div data-sidebar-backdrop /></div>',
  toast:
    '<div><Button onClick={()=>report("Order saved")}>Show toast</Button><C message={notice} type="success" duration={60000} /></div>',
  'desktop-tray-menu':
    '<C source="tray" disabled items={[{type:"action",id:"open",label:"Open orders"}]} />',
  'desktop-dialog': '<C disabled message="Delete this order?" />',
  'desktop-notification':
    '<C disabled notification={{title:"Order shipped",body:"SO–10480 is on its way"}} />',
  'desktop-window-chrome': '<C disabled title="Acme orders" />',
  'desktop-update-prompt':
    '<C event={{applyMode:"manual",version:"1.2.0",manualUpdateUrl:"https://example.com/download"}} />',
  'desktop-only':
    '<C fallback={<p>Desktop binding unavailable in this browser.</p>}>Desktop content</C>',
  'anchor-nav':
    '<C label="On this page"><C.Link href="#order-summary">Summary</C.Link><C.Link href="#order-items">Items</C.Link><C.Link href="#order-history">History</C.Link></C>',
  attachment: '<C title="Packing slip SO–10480.pdf" description="PDF · 184 KB" state="done" />',
  'attribute-chip': '<C name="status" value="shipped" />',
  'file-tree':
    '<C label="Order export" items={[{id:"orders",type:"folder",name:"orders",children:[{id:"summary",type:"file",name:"summary.csv"},{id:"lines",type:"file",name:"line-items.csv"}]}]} />',
  hero:
    '<C eyebrow="Orders" title="Fulfil every order on time" actions={<Button>Create order</Button>}>Track fulfillment across every channel.</C>',
  questionnaire:
    '<C title="How should this order ship?" options={[{value:"standard",label:"Standard"},{value:"express",label:"Express"}]} />',
  trace:
    '<C title="Order lookup" status="done" duration="2 steps · 3.8 s"><C.Line title="Fetch order SO–10480" duration="1.3 s" status="done" collapsible>Order found in Basel.</C.Line><C.Line title="Check stock" duration="2.5 s" status="done" /></C>',
  toc:
    '<C label="On this page"><C.Item href="#order-summary">Summary</C.Item><C.Item href="#order-items">Items</C.Item><C.Item href="#order-returns" level="3">Returns</C.Item></C>',
  resizable:
    '<C label="Order list" endLabel="Order details" startContent={<p>Orders</p>} endContent={<p>SO–10480 · Ready for fulfillment</p>} />',
  'file-path-chip': '<C path="exports/orders/summary.csv" />',
  direction:
    '<C as="section" dir="rtl" aria-label="Right-to-left order note"><p>SO–10480 · Ready for fulfillment</p></C>',
  'mcp-ui-widget': '<C src="./widget/" theme="studio-utility" title="Host-provided MCP widget" />',
  'a2ui-surface':
    '<C surfaceId="demo-surface" messages={[{version:"1.0",createSurface:{surfaceId:"demo-surface",catalogId:"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}},{version:"1.0",updateComponents:{surfaceId:"demo-surface",components:[{id:"root",component:"Text",text:"All services operational"}]}}]} />',
  'mcp-app-frame':
    '<C sandboxProxyUrl="https://sandbox.acme.example/mcp-sandbox" title="Interactive MCP App" />',
  'tool-approval-card':
    '<C intentId="intent-42" operation="deployments.rollback" summary="Roll back checkout-api to revision 18." resourceLabel="service/checkout-api" risk="high" onApprove={(id)=>report(`Approved ${id}`)} onReject={(id)=>report(`Rejected ${id}`)} />',
  'flow-diagram':
    '<C title="Approval pipeline" nodes={[{id:"plan",label:"Plan",status:"done"},{id:"approve",label:"Approve",subtitle:"Single-use intent",status:"active"},{id:"deploy",label:"Deploy",status:"idle"}]} edges={[{from:"plan",to:"approve",label:"propose"},{from:"approve",to:"deploy",label:"execute"}]} onSelectNode={(id)=>report(`Selected ${id}`)} />',
  'notification-actions':
    '<C actions={[{id:"approve",label:"Approve",style:"primary",state:"idle"},{id:"changes",label:"Request changes",style:"secondary",state:"idle"}]} onInvoke={(id)=>report(`Invoked ${id}`)} onReload={()=>report("Reloaded")} />',
  'notification-bell':
    '<C count={3} open={open} onClick={()=>{setOpen(!open);report(open?"Closed inbox":"Opened inbox");}} />',
  'notification-drawer':
    '<div><Button onClick={()=>setOpen(true)}>Open notifications</Button><C open={open} header={<strong>Notifications</strong>} onClose={()=>setOpen(false)}><p>3 unread notifications</p></C></div>',
  'notification-feed':
    '<C inbox={demoInbox} mode="standalone" onOpen={(item)=>report(`Opened ${item.title}`)} />',
  'notification-inbox':
    '<C dataSource={demoSource} mode="standalone" initialPage={{items:[demoItem]}} categories={["reviews","billing"]} onOpen={(item)=>report(`Opened ${item.title}`)} />',
  'notification-item':
    '<C item={demoItem} inbox={demoInbox} mode="standalone" onOpen={(item)=>report(`Opened ${item.title}`)} />',
  'notification-popover':
    '<div><Button onClick={()=>setOpen(!open)}>Toggle popover</Button><C open={open} header={<strong>Notifications</strong>} onClose={()=>setOpen(false)}><p>Review requested on #2896</p></C></div>',
  'notification-preferences': '<C model={demoPrefs} categories={["reviews","billing"]} />',
  'notification-quiet-day':
    '<C day={1} selected={open} onToggle={()=>{setOpen(!open);report(open?"Monday off":"Monday on");}} />',
  'notification-snooze-menu':
    '<C onSnooze={(iso)=>report(`Snoozed until ${iso}`)} timeZone="UTC" />',
  'notification-snooze-time-field':
    '<C date="2027-03-14" time="09:00" timeZone="America/New_York" onSnooze={(iso)=>report(`Snoozed until ${iso}`)} onCancel={()=>report("Cancelled")} />',
  'notification-tabs':
    '<C value={value === "unread" || value === "snoozed" || value === "archived" ? value : "all"} counts={{all:3,unread:2,snoozed:1,archived:0}} onChange={(tab)=>{setValue(tab);report(`Tab ${tab}`);}} />',
  'notification-toast':
    '<C title="Review requested" body="PR #2896 needs your approval." severity="info" action={{label:"Open",invoke:()=>report("Opened PR #2896")}} onDismiss={()=>report("Dismissed")} />',
  'push-device-list': '<C model={demoPush} />',
  'push-permission-banner':
    '<C model={demoPush} onDismiss={()=>report("Dismissed")} onDevices={()=>report("Opened devices")} />',
};

/** New simple registry entries automatically get a real minimal component example. */
export function componentExample(name: string, symbol: string, props: readonly PropDoc[]): string {
  const rich = RICH_EXAMPLES[name];
  if (rich) return rich.replace(/\bC\b/g, symbol);
  const attributes = new Map<string, string>();
  for (const prop of props.filter((p) => !p.optional && !p.name.startsWith('data-'))) {
    if (prop.name === 'children') continue;
    let value: string;
    if (prop.type === 'string') value = JSON.stringify(prop.name);
    else if (prop.type === 'number') value = '{1}';
    else if (prop.type === 'boolean') value = '{true}';
    else if (prop.type.startsWith('"')) value = prop.type.split(' | ')[0];
    else if (prop.type.includes('=>')) value = '{() => {}}';
    else if (prop.type.endsWith('[]')) value = '{[]}';
    else throw new Error(`Add a rich preview for ${name}: required ${prop.name}: ${prop.type}`);
    attributes.set(prop.name, `${prop.name}=${value}`);
  }
  return `<${symbol} ${[...attributes.values()].join(' ')}>${name}</${symbol}>`;
}
