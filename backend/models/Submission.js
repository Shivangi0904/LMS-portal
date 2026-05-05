const mongoose = require('mongoose');

const submissionSchema = new mongoose.Schema({
  assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  studentName: { type: String },
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  rollNumber: { type: String },
  prnNumber: { type: String },
  teammates: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  githubUrl: { type: String },
  githubLink: { type: String },
  zipUrl: { type: String },
  zipFileUrl: { type: String },
  zipStorageKey: { type: String },
  readmeText: { type: String },
  readmeUrl: { type: String },
  readmeStorageKey: { type: String },
  imageUrls: [{ type: String }],
  screenshots: [{ type: String }],
  imageStorageKeys: [{ type: String }],
  storageType: { type: String, default: 'legacy' },
  submissionDate: { type: Date, default: Date.now },
  status: { type: String, enum: ['active', 'deleted'], default: 'active' },
  manualOverride: { type: Boolean, default: false },
  badges: [{ type: String }],
  evaluations: [{
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    studentName: { type: String },
    marks: { type: Number },
    feedback: { type: String, default: '' }
  }],
  marks: { type: Number },
  feedback: { type: String }
}, { timestamps: true });

module.exports = mongoose.model('Submission', submissionSchema);
