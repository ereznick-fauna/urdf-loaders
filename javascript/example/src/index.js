/* globals */
import * as THREE from 'three';
import { registerDragEvents } from './dragAndDrop.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import URDFManipulator from '../../src/urdf-manipulator-element.js';

customElements.define('urdf-viewer', URDFManipulator);

// declare these globally for the sake of the example.
// Hack to make the build work with webpack for now.
// TODO: Remove this once modules or parcel is being used
const viewer = document.querySelector('urdf-viewer');

const limitsToggle = document.getElementById('ignore-joint-limits');
const collisionToggle = document.getElementById('collision-toggle');
const radiansToggle = document.getElementById('radians-toggle');
const autocenterToggle = document.getElementById('autocenter-toggle');
const upSelect = document.getElementById('up-select');
const sliderList = document.querySelector('#controls ul');
const controlsel = document.getElementById('controls');
const controlsToggle = document.getElementById('toggle-controls');
const animToggle = document.getElementById('do-animate');
const hideFixedToggle = document.getElementById('hide-fixed');
const framesToggle = document.getElementById('frames-toggle');
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 1 / DEG2RAD;
let sliders = {};

// Axis visualization constants & state
const AXIS_LAYER = 1;
const AXIS_WIDTH_NORMAL = 0.003;
const AXIS_WIDTH_HOVERED = 0.008;
const AXIS_LENGTH = 0.15;
let axisObjects = {};
let currentAxisHoveredJoint = null;
const axisRaycaster = new THREE.Raycaster();
axisRaycaster.layers.set(AXIS_LAYER);

// Global Functions
const setColor = color => {

    document.body.style.backgroundColor = color;
    viewer.highlightColor = '#' + (new THREE.Color(0xffffff)).lerp(new THREE.Color(color), 0.35).getHexString();

};

// Events
// toggle checkbox
limitsToggle.addEventListener('click', () => {
    limitsToggle.classList.toggle('checked');
    viewer.ignoreLimits = limitsToggle.classList.contains('checked');
});

radiansToggle.addEventListener('click', () => {
    radiansToggle.classList.toggle('checked');
    Object
        .values(sliders)
        .forEach(sl => sl.update());
});

collisionToggle.addEventListener('click', () => {
    collisionToggle.classList.toggle('checked');
    viewer.showCollision = collisionToggle.classList.contains('checked');
});

autocenterToggle.addEventListener('click', () => {
    autocenterToggle.classList.toggle('checked');
    viewer.noAutoRecenter = !autocenterToggle.classList.contains('checked');
});

hideFixedToggle.addEventListener('click', () => {
    hideFixedToggle.classList.toggle('checked');

    const hideFixed = hideFixedToggle.classList.contains('checked');
    if (hideFixed) controlsel.classList.add('hide-fixed');
    else controlsel.classList.remove('hide-fixed');

});

const createAxisLine = (axis, color, jointName) => {

    const positions = axis === 'x'
        ? [0, 0, 0, AXIS_LENGTH, 0, 0]
        : axis === 'y'
            ? [0, 0, 0, 0, AXIS_LENGTH, 0]
            : [0, 0, 0, 0, 0, AXIS_LENGTH];

    const geometry = new LineGeometry();
    geometry.setPositions(positions);

    const material = new LineMaterial({
        color: color,
        linewidth: AXIS_WIDTH_NORMAL,
        worldUnits: true,
    });

    const line = new Line2(geometry, material);
    line.layers.set(AXIS_LAYER);
    line.userData.jointName = jointName;
    line.computeLineDistances();
    return line;

};

const addFrameHelpers = () => {

    const r = viewer.robot;
    if (!r) return;

    viewer.camera.layers.enable(AXIS_LAYER);

    Object.values(r.joints).forEach(joint => {

        if (axisObjects[joint.name]) return;

        const group = new THREE.Group();
        group.name = '__axesHelper';

        const xLine = createAxisLine('x', 0xff0000, joint.name);
        const yLine = createAxisLine('y', 0x00ff00, joint.name);
        const zLine = createAxisLine('z', 0x0000ff, joint.name);

        group.add(xLine, yLine, zLine);
        joint.add(group);

        axisObjects[joint.name] = { group, lines: [xLine, yLine, zLine] };

    });

};

const removeFrameHelpers = () => {

    Object.values(axisObjects).forEach(({ group, lines }) => {

        lines.forEach(line => {

            line.geometry.dispose();
            line.material.dispose();

        });

        if (group.parent) group.parent.remove(group);

    });
    axisObjects = {};
    viewer.camera.layers.disable(AXIS_LAYER);

};

const highlightJointAxes = (joint, highlight) => {

    const traverse = c => {

        if (c.type === 'Mesh') {

            if (highlight) {

                if (!c.__axisOrigMaterial) {

                    c.__axisOrigMaterial = c.material;
                    c.material = viewer.highlightMaterial;

                }

            } else {

                if (c.__axisOrigMaterial) {

                    c.material = c.__axisOrigMaterial;
                    delete c.__axisOrigMaterial;

                }

            }

        }

        // Stop at child joints (but still process current joint's direct children)
        if (c === joint || !(c.isURDFJoint)) {

            for (let i = 0; i < c.children.length; i++) {

                const child = c.children[i];
                if (!child.isURDFCollider) traverse(child);

            }

        }

    };

    traverse(joint);

};

const setAxisLineWidth = (jointName, width) => {

    const entry = axisObjects[jointName];
    if (!entry) return;
    entry.lines.forEach(line => {

        line.material.linewidth = width;

    });

};

const clearAxisHover = () => {

    if (currentAxisHoveredJoint) {

        const r = viewer.robot;
        if (r) {

            const joint = r.joints[currentAxisHoveredJoint];
            if (joint) highlightJointAxes(joint, false);

        }

        setAxisLineWidth(currentAxisHoveredJoint, AXIS_WIDTH_NORMAL);

        const li = document.querySelector(`li[joint-name="${ currentAxisHoveredJoint }"]`);
        if (li) li.removeAttribute('robot-hovered');

        currentAxisHoveredJoint = null;
        viewer.redraw();

    }

};

const onAxisMouseMove = e => {

    if (Object.keys(axisObjects).length === 0) return;

    const el = viewer.renderer.domElement;
    const rect = el.getBoundingClientRect();
    const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );

    axisRaycaster.setFromCamera(mouse, viewer.camera);
    const intersections = axisRaycaster.intersectObjects(
        Object.values(axisObjects).flatMap(o => o.lines),
        false,
    );

    if (intersections.length > 0) {

        const jointName = intersections[0].object.userData.jointName;

        if (jointName !== currentAxisHoveredJoint) {

            clearAxisHover();

            currentAxisHoveredJoint = jointName;
            setAxisLineWidth(jointName, AXIS_WIDTH_HOVERED);

            const r = viewer.robot;
            if (r && r.joints[jointName]) {

                highlightJointAxes(r.joints[jointName], true);

            }

            const li = document.querySelector(`li[joint-name="${ jointName }"]`);
            if (li) li.setAttribute('robot-hovered', true);

            viewer.redraw();

        }

    } else {

        clearAxisHover();

    }

};

framesToggle.addEventListener('click', () => {

    framesToggle.classList.toggle('checked');
    if (framesToggle.classList.contains('checked')) {
        addFrameHelpers();
    } else {
        removeFrameHelpers();
    }

});

upSelect.addEventListener('change', () => viewer.up = upSelect.value);

controlsToggle.addEventListener('click', () => controlsel.classList.toggle('hidden'));

// watch for urdf changes
viewer.addEventListener('urdf-change', () => {

    clearAxisHover();
    removeFrameHelpers();

    Object
        .values(sliders)
        .forEach(sl => sl.remove());
    sliders = {};

});

viewer.addEventListener('ignore-limits-change', () => {

    Object
        .values(sliders)
        .forEach(sl => sl.update());

});

viewer.addEventListener('angle-change', e => {

    if (sliders[e.detail]) sliders[e.detail].update();

});

viewer.addEventListener('joint-mouseover', e => {

    const j = document.querySelector(`li[joint-name="${ e.detail }"]`);
    if (j) j.setAttribute('robot-hovered', true);

});

viewer.addEventListener('joint-mouseout', e => {

    const j = document.querySelector(`li[joint-name="${ e.detail }"]`);
    if (j) j.removeAttribute('robot-hovered');

});

let originalNoAutoRecenter;
viewer.addEventListener('manipulate-start', e => {

    const j = document.querySelector(`li[joint-name="${ e.detail }"]`);
    if (j) {
        j.scrollIntoView({ block: 'nearest' });
        window.scrollTo(0, 0);
    }

    originalNoAutoRecenter = viewer.noAutoRecenter;
    viewer.noAutoRecenter = true;

});

viewer.addEventListener('manipulate-end', e => {

    viewer.noAutoRecenter = originalNoAutoRecenter;

});

// create the sliders
viewer.addEventListener('urdf-processed', () => {

    const r = viewer.robot;
    Object
        .keys(r.joints)
        .sort((a, b) => {

            const da = a.split(/[^\d]+/g).filter(v => !!v).pop();
            const db = b.split(/[^\d]+/g).filter(v => !!v).pop();

            if (da !== undefined && db !== undefined) {
                const delta = parseFloat(da) - parseFloat(db);
                if (delta !== 0) return delta;
            }

            if (a > b) return 1;
            if (b > a) return -1;
            return 0;

        })
        .map(key => r.joints[key])
        .forEach(joint => {

            const li = document.createElement('li');
            li.innerHTML =
            `
            <span title="${ joint.name }">${ joint.name }</span>
            <input type="range" value="0" step="0.0001"/>
            <input type="number" step="0.0001" />
            `;
            li.setAttribute('joint-type', joint.jointType);
            li.setAttribute('joint-name', joint.name);

            sliderList.appendChild(li);

            // update the joint display
            const slider = li.querySelector('input[type="range"]');
            const input = li.querySelector('input[type="number"]');
            li.update = () => {
                const degMultiplier = radiansToggle.classList.contains('checked') ? 1.0 : RAD2DEG;
                let angle = joint.angle;

                if (joint.jointType === 'revolute' || joint.jointType === 'continuous') {
                    angle *= degMultiplier;
                }

                if (Math.abs(angle) > 1) {
                    angle = angle.toFixed(1);
                } else {
                    angle = angle.toPrecision(2);
                }

                input.value = parseFloat(angle);

                // directly input the value
                slider.value = joint.angle;

                if (viewer.ignoreLimits || joint.jointType === 'continuous') {
                    slider.min = -6.28;
                    slider.max = 6.28;

                    input.min = -6.28 * degMultiplier;
                    input.max = 6.28 * degMultiplier;
                } else {
                    slider.min = joint.limit.lower;
                    slider.max = joint.limit.upper;

                    input.min = joint.limit.lower * degMultiplier;
                    input.max = joint.limit.upper * degMultiplier;
                }
            };

            switch (joint.jointType) {

                case 'continuous':
                case 'prismatic':
                case 'revolute':
                    break;
                default:
                    li.update = () => {};
                    input.remove();
                    slider.remove();

            }

            slider.addEventListener('input', () => {
                viewer.setJointValue(joint.name, slider.value);
                li.update();
            });

            input.addEventListener('change', () => {
                const degMultiplier = radiansToggle.classList.contains('checked') ? 1.0 : DEG2RAD;
                viewer.setJointValue(joint.name, input.value * degMultiplier);
                li.update();
            });

            li.addEventListener('mouseenter', () => {

                setAxisLineWidth(joint.name, AXIS_WIDTH_HOVERED);
                viewer.redraw();

            });

            li.addEventListener('mouseleave', () => {

                setAxisLineWidth(joint.name, AXIS_WIDTH_NORMAL);
                viewer.redraw();

            });

            li.update();

            sliders[joint.name] = li;

        });

    if (framesToggle.classList.contains('checked')) {
        addFrameHelpers();
    }

});

document.addEventListener('WebComponentsReady', () => {

    viewer.loadMeshFunc = (path, manager, done) => {

        const ext = path.split(/\./g).pop().toLowerCase();
        switch (ext) {

            case 'gltf':
            case 'glb':
                new GLTFLoader(manager).load(
                    path,
                    result => done(result.scene),
                    null,
                    err => done(null, err),
                );
                break;
            case 'obj':
                new OBJLoader(manager).load(
                    path,
                    result => done(result),
                    null,
                    err => done(null, err),
                );
                break;
            case 'dae':
                new ColladaLoader(manager).load(
                    path,
                    result => done(result.scene),
                    null,
                    err => done(null, err),
                );
                break;
            case 'stl':
                new STLLoader(manager).load(
                    path,
                    result => {
                        const material = new THREE.MeshPhongMaterial();
                        const mesh = new THREE.Mesh(result, material);
                        done(mesh);
                    },
                    null,
                    err => done(null, err),
                );
                break;

        }

    };

    document.querySelector('li[urdf]').dispatchEvent(new Event('click'));

    if (/javascript\/example\/bundle/i.test(window.location)) {
        viewer.package = '../../../urdf';
    }

    registerDragEvents(viewer, () => {
        setColor('#263238');
        animToggle.classList.remove('checked');
        updateList();
    });

    viewer.renderer.domElement.addEventListener('mousemove', onAxisMouseMove);

});

// init 2D UI and animation
const updateAngles = () => {

    if (!viewer.setJointValue) return;

    // reset everything to 0 first
    const resetJointValues = viewer.angles;
    for (const name in resetJointValues) resetJointValues[name] = 0;
    viewer.setJointValues(resetJointValues);

    // animate the legs
    const time = Date.now() / 3e2;
    for (let i = 1; i <= 6; i++) {

        const offset = i * Math.PI / 3;
        const ratio = Math.max(0, Math.sin(time + offset));

        viewer.setJointValue(`HP${ i }`, THREE.MathUtils.lerp(30, 0, ratio) * DEG2RAD);
        viewer.setJointValue(`KP${ i }`, THREE.MathUtils.lerp(90, 150, ratio) * DEG2RAD);
        viewer.setJointValue(`AP${ i }`, THREE.MathUtils.lerp(-30, -60, ratio) * DEG2RAD);

        viewer.setJointValue(`TC${ i }A`, THREE.MathUtils.lerp(0, 0.065, ratio));
        viewer.setJointValue(`TC${ i }B`, THREE.MathUtils.lerp(0, 0.065, ratio));

        viewer.setJointValue(`W${ i }`, window.performance.now() * 0.001);

    }

};

const updateLoop = () => {

    if (animToggle.classList.contains('checked')) {
        updateAngles();
    }

    requestAnimationFrame(updateLoop);

};

const updateList = () => {

    document.querySelectorAll('#urdf-options li[urdf]').forEach(el => {

        el.addEventListener('click', e => {

            const urdf = e.target.getAttribute('urdf');
            const color = e.target.getAttribute('color');

            viewer.up = '-Z';
            document.getElementById('up-select').value = viewer.up;
            viewer.urdf = urdf;
            animToggle.classList.add('checked');
            setColor(color);

        });

    });

};

updateList();

document.addEventListener('WebComponentsReady', () => {

    animToggle.addEventListener('click', () => animToggle.classList.toggle('checked'));

    // stop the animation if user tried to manipulate the model
    viewer.addEventListener('manipulate-start', e => animToggle.classList.remove('checked'));
    viewer.addEventListener('urdf-processed', e => updateAngles());
    updateLoop();
    viewer.camera.position.set(-5.5, 3.5, 5.5);

});
